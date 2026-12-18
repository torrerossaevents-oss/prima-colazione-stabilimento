/**
 * Flusso completo, pezzo F8a (progetto v4, regole di architetto-v2 «Avviso a Teo» e v3 R1): avvisi del flusso e passi
 * dell'ordine. Calcoli puri, niente nello stato.
 * - Rosso «Da scaricare»: carico confermato, numero registrato sull'uscita in corso, magazzino non sceso (motivo da
 *   unloadBlock). Niente avviso con lo scarico a mano acceso né per i pronti di prima (senza conferma).
 * - «Da chiarire»: ambra fino a 15 minuti, rosso da 16; titolo della scheda «(!) Da chiarire» / «(!) Da scaricare».
 * - Ambra: «Parte più tardi» fino al giorno della partenza (catena del freddo), pedane da aggiornare (caso 9), pedane
 *   alla versione 6 o oltre.
 * - order-flow: terzo passo «Carico confermato»; dopo il numero, scarico fermo = passo «Partito» 'stopped' con il motivo.
 * - Prova a caso, seme fisso 20261221, 320 casi: proprietà degli avvisi e nessun cambio dello stato.
 * Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOADS_WARN_TEXT, notLeftColdText, palletsMismatch, unloadBlock, type Action, type LoadPallet, type State } from '../lib/domain.ts';
import { flowAlerts, flowTitlePrefix, sinceText, UNCLEAR_RED_MINUTES, type FlowAlert } from '../lib/flow-alerts.ts';
import { FLOW_STEPS, orderFlow, UNLOAD_STOPPED_TEXT } from '../lib/order-flow.ts';
import { act, base, dispatch, lastOrder, lotId, newOrder, NOW, order, prepare, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const M1 = 'Furgone PROVA 1';
const T0 = Date.parse(NOW);
const MIN = 60_000;
const P = (s: State, orderId: string, extra: Record<string, unknown> = {}) => act(s, { type: 'order.prepare', orderId, ...extra } as Action);
const ISSUE = (s: State, orderId: string, number: string) => act(s, { type: 'ts.issue', entries: [{ ref: order(s, orderId).ts!.ref, number, date: TODAY }], source: 'mano' });
const pal = (s: State, k: LoadPallet['k'], ...rows: [string, number][]): LoadPallet => ({ k, r: rows.map(([code, q]) => [lotId(s, code), q]) });
const kinds = (list: FlowAlert[]) => list.map(a => `${a.tone}:${a.kind}`);
const of = (list: FlowAlert[], orderId: string) => list.filter(a => a.orderId === orderId);

/** Market PROVA Bianchi (consegniamo noi), confermato con pedane e mezzo M1, passato a TeamSystem. */
function confirmedSent(): { s: State; a: string } {
  let s = base();
  s = newOrder(s, '8101', [['261204', 54], ['261206', 10]]); const a = lastOrder(s);
  s = P(s, a, { load: { pallets: [pal(s, 'intera', ['261204', 54]), pal(s, 'strati', ['261206', 10])], vehicleId: vehicleId(s, M1), epalOut: 2 } });
  s = send(s, [a]);
  return { s, a };
}

test('scarico riuscito al numero: nessun avviso, ordine partito', () => {
  const made = confirmedSent(); let { s } = made;
  s = ISSUE(s, made.a, '812');
  assert.equal(order(s, made.a).status, 'dispatched');
  assert.deepEqual(flowAlerts(s, T0, TODAY), []);
  assert.equal(flowTitlePrefix(flowAlerts(s, T0, TODAY)), undefined);
});

test('numero registrato ma non scaricato (mezzo disattivato): rosso «Da scaricare» con il motivo, titolo e passo fermo', () => {
  const made = confirmedSent(); const { a } = made; let { s } = made;
  s = act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, M1), active: false });
  s = ISSUE(s, a, '813');
  assert.equal(order(s, a).status, 'prepared');
  const alerts = flowAlerts(s, T0, TODAY);
  assert.deepEqual(kinds(alerts), ['stop:scaricare']);
  assert.equal(alerts[0].orderId, a);
  assert.equal(alerts[0].title, 'Da scaricare: Market PROVA Bianchi · DDT 813');
  assert.equal(alerts[0].detail, `DDT 813 del 11/12/2026 registrato, il magazzino non è sceso. ${unloadBlock(s, order(s, a), TODAY)}`);
  assert.match(alerts[0].detail, /Il mezzo Furgone PROVA 1 è disattivato: registra la partenza con un altro mezzo\.$/);
  assert.equal(flowTitlePrefix(alerts), '(!) Da scaricare');
  // Passi dell'ordine: «Partito» fermo, con lo stesso motivo; la partenza a mano resta il rimedio.
  const f = orderFlow(s, order(s, a), TODAY);
  assert.deepEqual(f.steps, ['done', 'done', 'done', 'done', 'done', 'stopped']);
  assert.equal(f.current, 5); assert.equal(f.primary, 'dispatch'); assert.equal(f.label, 'Registra la partenza');
  assert.equal(f.stopped, unloadBlock(s, order(s, a), TODAY));
  // Partenza a mano con un altro mezzo: l'avviso sparisce.
  s = act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, M1), active: true });
  s = act(s, { type: 'order.dispatch', orderId: a, load: { pallets: 2, epalOut: 2, vehicleId: vehicleId(s, M1) } } as Action);
  assert.equal(order(s, a).status, 'dispatched');
  assert.deepEqual(flowAlerts(s, T0, TODAY), []);
});

test('causa sparita dopo il numero (mezzo riattivato): resta rosso con il testo dello scarico fermo', () => {
  const made = confirmedSent(); const { a } = made; let { s } = made;
  s = act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, M1), active: false });
  s = ISSUE(s, a, '814');
  s = act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, M1), active: true });
  assert.equal(unloadBlock(s, order(s, a), TODAY), undefined);
  const [alert] = flowAlerts(s, T0, TODAY);
  assert.equal(alert.detail, `DDT 814 del 11/12/2026 registrato, il magazzino non è sceso. ${UNLOAD_STOPPED_TEXT}`);
  assert.equal(orderFlow(s, order(s, a), TODAY).stopped, UNLOAD_STOPPED_TEXT);
});

test('firma cambiata dopo il passaggio, poi numero: rosso «Da scaricare»; il passo resta «Salva il numero»', () => {
  let s = base();
  s = newOrder(s, '8103', [['261205', 20], ['261207', 10]]); const a = lastOrder(s);
  s = P(s, a); s = send(s, [a], 'FA');
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Cartone rotto (prova)' });
  s = act(s, { type: 'order.prepare', orderId: a, lines: [{ lotId: lotId(s, '261205'), quantity: 20 }, { lotId: lotId(s, '261207'), quantity: 9, reason: 'mancano' }], confirmPartial: true } as Action);
  s = ISSUE(s, a, '47');
  // Il numero si registra la prima volta con la firma vecchia (F6): lo scarico non parte.
  assert.equal(order(s, a).status, 'prepared');
  const alerts = flowAlerts(s, T0, TODAY);
  assert.deepEqual(kinds(alerts), ['stop:scaricare']);
  assert.match(alerts[0].detail, /^Fattura accompagnatoria 47 del 11\/12\/2026 registrato, il magazzino non è sceso\. Il carico è cambiato dopo il passaggio a TeamSystem/);
  assert.equal(orderFlow(s, order(s, a), TODAY).primary, 'tsNumber');
});

test('scarico a mano acceso e pronto di prima (senza conferma): nessun rosso, «Registra la partenza» come prima', () => {
  const made = confirmedSent(); const { a } = made; let { s } = made;
  s = act(s, { type: 'carichi.update', settings: { autoUnload: false } });
  s = ISSUE(s, a, '815');
  assert.equal(order(s, a).status, 'prepared');
  assert.deepEqual(flowAlerts(s, T0, TODAY), []);
  assert.deepEqual(orderFlow(s, order(s, a), TODAY), { steps: ['done', 'done', 'done', 'done', 'done', 'current'], current: 5, primary: 'dispatch', label: 'Registra la partenza', waitsAdmin: false });
  let t = base();
  t = newOrder(t, '8103', [['261205', 10]]); const b = lastOrder(t);
  t = prepare(t, b); t = structuredClone(t); delete order(t, b).prepared!.confirm;
  t = send(t, [b], 'FA'); t = ISSUE(t, b, '48');
  assert.equal(order(t, b).status, 'prepared');
  assert.deepEqual(flowAlerts(t, T0, TODAY), []);
  assert.deepEqual(orderFlow(t, order(t, b), TODAY).steps, ['done', 'done', 'done', 'done', 'done', 'current']);
});

test('«Da chiarire»: ambra fino a 15 minuti, rosso dal sedicesimo, titolo della scheda', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = act(s, { type: 'order.unclear', orderId: a, note: 'Lotto illeggibile (prova)', row: 2 } as Action);
  const at = (m: number) => flowAlerts(s, T0 + m * MIN, TODAY);
  assert.deepEqual(kinds(at(0)), ['warn:chiarire']);
  assert.deepEqual(kinds(at(UNCLEAR_RED_MINUTES)), ['warn:chiarire'], '15 minuti: ancora ambra');
  assert.deepEqual(kinds(at(16)), ['stop:chiarire'], '16 minuti: rosso');
  assert.equal(at(5)[0].title, 'Da chiarire da 5 min: Market PROVA Bianchi');
  assert.equal(at(5)[0].detail, 'Riga R2: Lotto illeggibile (prova). Il carico non si conferma e il documento non si fa finché non è chiarito. Dopo 15 minuti l’avviso diventa rosso.');
  assert.equal(at(16)[0].title, 'Da chiarire da 16 min: Market PROVA Bianchi');
  assert.equal(at(16)[0].detail, 'Riga R2: Lotto illeggibile (prova). Il carico non si conferma e il documento non si fa finché non è chiarito.');
  assert.equal(flowTitlePrefix(at(5)), undefined, 'ambra: niente titolo');
  assert.equal(flowTitlePrefix(at(16)), '(!) Da chiarire');
  // Con anche un «Da scaricare»: tutte e due le parole, prima i rossi.
  const made = confirmedSent(); let t = made.s;
  t = act(t, { type: 'vehicle.active', vehicleId: vehicleId(t, M1), active: false }); t = ISSUE(t, made.a, '816');
  t = newOrder(t, '8101', [['261204', 10]]); const b = lastOrder(t);
  t = act(t, { type: 'order.unclear', orderId: b, note: 'Quantità non chiara (prova)' } as Action);
  const both = flowAlerts(t, T0 + 20 * MIN, TODAY);
  assert.deepEqual(kinds(both), ['stop:scaricare', 'stop:chiarire']);
  assert.equal(flowTitlePrefix(both), '(!) Da chiarire · Da scaricare');
  // La conferma del carico toglie «Da chiarire».
  s = P(s, a);
  assert.deepEqual(flowAlerts(s, T0 + 30 * MIN, TODAY), []);
});

test('sinceText: minuti, ore e un altro giorno', () => {
  assert.equal(sinceText(NOW, T0 + 16 * MIN), 'da 16 min');
  assert.equal(sinceText(NOW, T0 + 60 * MIN), 'da 1 h');
  assert.equal(sinceText(NOW, T0 + 125 * MIN), 'da 2 h 5 min');
  assert.equal(sinceText('2026-12-10T16:40:00.000Z', T0), 'dal 10/12 alle 17:40');
});

test('«Parte più tardi»: ambra con la catena del freddo fino al giorno della partenza; sparisce con «Non parte più»', () => {
  let s = base();
  s = act(s, { type: 'lot.receive', lot: { productId: s.products.find(p => p.code === '00210')!.id, code: '261130', expiry: '2026-12-12', area: 'Cella PROVA', quantity: 20 } });
  s = newOrder(s, '8103', [['261130', 20]]); const a = lastOrder(s);
  s = P(s, a); s = send(s, [a], 'FA'); s = ISSUE(s, a, '49');
  assert.equal(order(s, a).status, 'dispatched');
  s = act(s, { type: 'order.notLeft', orderId: a, n: 1, mode: 'later', day: '2026-12-14', where: 'cella', reason: 'Cliente non passato (prova)' } as Action);
  const day = (d: string) => flowAlerts(s, Date.parse(d + 'T09:00:00.000Z'), d);
  const [alert] = day(TODAY);
  assert.equal(alert.kind, 'freddo'); assert.equal(alert.tone, 'warn'); assert.equal(alert.n, 1);
  assert.equal(alert.title, 'Catena del freddo: Forno PROVA Verdi, parte il 14/12');
  assert.equal(alert.detail, `Fattura accompagnatoria 49 del 11/12/2026, merce in cella. ${notLeftColdText('cella')} Il lotto 261130 scade il 12/12/2026, prima della partenza.`);
  assert.deepEqual(kinds(day('2026-12-14')), ['warn:freddo'], 'il giorno della partenza c’è ancora');
  assert.deepEqual(day('2026-12-15'), [], 'il giorno dopo no');
  s = act(s, { type: 'order.notLeft', orderId: a, n: 1, mode: 'never', reason: 'Merce non sicura (prova)' } as Action);
  assert.deepEqual(day(TODAY), [], 'dopo «Non parte più» no');
});

test('caso 9: correzione della partenza (+5) su un’uscita con pedane = ambra «Pedane dell’uscita 1 da aggiornare», poi sparisce', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 65], ['261206', 10]]); const a = lastOrder(s);
  const lines = [{ lotId: lotId(s, '261204'), quantity: 60, reason: 'mancano' }, { lotId: lotId(s, '261206'), quantity: 10 }];
  s = P(s, a, { lines, load: { pallets: [pal(s, 'intera', ['261204', 54]), pal(s, 'mista', ['261204', 6], ['261206', 10])], vehicleId: vehicleId(s, M1) } });
  s = send(s, [a]); s = ISSUE(s, a, '812');
  assert.deepEqual(flowAlerts(s, T0, TODAY), []);
  s = prepare(s, a); s = dispatch(s, a, { correctionOf: 1 });
  assert.equal(palletsMismatch(order(s, a), 1), true);
  const alerts = of(flowAlerts(s, T0, TODAY), a).filter(x => x.kind === 'pedane');
  assert.equal(alerts.length, 1);
  assert.deepEqual({ ...alerts[0] }, { key: `pedane:${a}:1`, tone: 'warn', kind: 'pedane', orderId: a, customer: 'Market PROVA Bianchi', n: 1, title: 'Pedane dell’uscita 1 da aggiornare: Market PROVA Bianchi', detail: 'Le pedane salvate non tornano con i lotti partiti: riscrivile come sul foglio firmato.' });
  assert.equal(flowTitlePrefix(flowAlerts(s, T0, TODAY)), undefined, 'ambra: niente titolo');
  s = act(s, { type: 'order.palletsFix', orderId: a, n: 1, load: { pallets: [pal(s, 'intera', ['261204', 54]), pal(s, 'mista', ['261204', 11], ['261206', 10])] }, reason: 'Pedane ricontate (prova)' } as Action);
  assert.deepEqual(of(flowAlerts(s, T0, TODAY), a).filter(x => x.kind === 'pedane'), []);
});

test('pedane alla versione 6: ambra «Troppe correzioni» sul pronto; sull’uscita partita solo il giorno della correzione', () => {
  const made = confirmedSent(); const { a } = made; let { s } = made;
  const fix = (x: State, k: LoadPallet['k']) => act(x, { type: 'order.palletsFix', orderId: a, load: { pallets: [pal(x, k, ['261204', 54]), pal(x, 'strati', ['261206', 10])] }, reason: 'Pedane ricontate (prova)' } as Action);
  for (let v = 2; v <= 5; v++) s = fix(s, v % 2 ? 'intera' : 'mista');
  assert.equal(order(s, a).prepared!.loads!.at(-1)!.v, 5);
  assert.deepEqual(flowAlerts(s, T0, TODAY), [], 'v5: niente');
  s = fix(s, 'intera');
  assert.equal(order(s, a).prepared!.loads!.at(-1)!.v, 6);
  const [alert] = flowAlerts(s, T0, TODAY);
  assert.equal(alert.kind, 'versioni'); assert.equal(alert.title, 'Pedane alla versione 6: Market PROVA Bianchi');
  assert.equal(alert.detail, `${LOADS_WARN_TEXT} Le versioni di prima sono nello storico.`);
  s = ISSUE(s, a, '820');
  assert.equal(order(s, a).status, 'dispatched');
  assert.deepEqual(kinds(flowAlerts(s, T0, TODAY)), ['warn:versioni'], 'partita oggi, ultima versione di oggi');
  assert.deepEqual(flowAlerts(s, T0 + 24 * 60 * MIN, '2026-12-12'), [], 'il giorno dopo no');
});

test('order-flow: terzo passo «Carico confermato»', () => {
  assert.deepEqual(FLOW_STEPS, ['Ordine', 'Pedane', 'Carico confermato', 'TeamSystem', 'Numero', 'Partito']);
});

/** Generatore con seme fisso (mulberry32). */
function rng(seed: number) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('prova a caso, seme 20261221, 320 casi: rossi solo per le due ragioni, nessun cambio dello stato, mai un errore', () => {
  const r = rng(20261221); const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  let reds = 0; let ambers = 0;
  for (let i = 0; i < 320; i++) {
    let s = base();
    const ritira = r() < 0.3;
    s = newOrder(s, ritira ? '8103' : '8101', ritira ? [['261205', 20]] : [['261204', 54], ['261206', 10]]); const a = lastOrder(s);
    const step = pick(['unclear', 'prepared', 'sent', 'issued', 'issued', 'issued']);
    let unclearAt: number | undefined;
    if (step === 'unclear') { s = act(s, { type: 'order.unclear', orderId: a, note: 'Nota (prova)' } as Action); unclearAt = T0; }
    else {
      const withLoad = !ritira && r() < 0.7;
      s = P(s, a, withLoad ? { load: { pallets: [pal(s, 'intera', ['261204', 54]), pal(s, 'strati', ['261206', 10])], vehicleId: vehicleId(s, M1) } } : {});
      if (r() < 0.15) { s = structuredClone(s); delete order(s, a).prepared!.confirm; }
      if (step !== 'prepared') {
        s = send(s, [a], ritira ? 'FA' : 'DDT');
        if (r() < 0.2) s = act(s, { type: 'carichi.update', settings: { autoUnload: false } });
        if (!ritira && r() < 0.3) s = act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, M1), active: false });
        if (step === 'issued') s = ISSUE(s, a, String(900 + i));
        if (order(s, a).status === 'dispatched' && r() < 0.4) s = act(s, { type: 'order.notLeft', orderId: a, n: 1, mode: 'later', day: pick(['2026-12-11', '2026-12-12']), where: pick(['cella', 'camion']), reason: 'Prova' } as Action);
      }
    }
    const minutes = Math.floor(r() * 40); const now = T0 + minutes * MIN;
    const frozen = structuredClone(s); const alerts = flowAlerts(s, now, TODAY);
    assert.deepEqual(s, frozen, 'lo stato non cambia');
    const o = order(s, a);
    const red = alerts.filter(x => x.tone === 'stop');
    const shouldUnload = o.status === 'prepared' && Boolean(o.prepared?.confirm) && Boolean(o.ts?.number) && s.carichi?.autoUnload === true;
    assert.equal(red.some(x => x.kind === 'scaricare'), shouldUnload, `caso ${i}: da scaricare`);
    assert.equal(red.some(x => x.kind === 'chiarire'), unclearAt !== undefined && minutes > UNCLEAR_RED_MINUTES, `caso ${i}: da chiarire rosso`);
    assert.equal(alerts.some(x => x.kind === 'chiarire' && x.tone === 'warn'), unclearAt !== undefined && minutes <= UNCLEAR_RED_MINUTES, `caso ${i}: da chiarire ambra`);
    assert.equal(alerts.some(x => x.kind === 'freddo'), Boolean(o.documents.some(d => d.late)), `caso ${i}: catena del freddo`);
    for (const x of alerts) { assert.equal(x.orderId, a); assert.ok(x.title.includes(o.customer)); assert.ok(!x.detail.includes('undefined')); }
    assert.equal(new Set(alerts.map(x => x.key)).size, alerts.length, 'chiavi uniche');
    const f = orderFlow(s, o, TODAY);
    // Passo «Partito» fermo solo con un «Da scaricare» (e il documento non da rifare), sempre con il motivo.
    assert.equal(f.steps[5] === 'stopped', f.stopped !== undefined, `caso ${i}: passo fermo con il motivo`);
    if (f.stopped !== undefined) { assert.ok(shouldUnload, `caso ${i}: fermo solo da scaricare`); assert.equal(f.primary, 'dispatch'); assert.equal(f.stopped, unloadBlock(s, o, TODAY) ?? UNLOAD_STOPPED_TEXT); }
    reds += red.length; ambers += alerts.length - red.length;
  }
  assert.ok(reds >= 30 && ambers >= 30, `copertura: ${reds} rossi, ${ambers} ambra`);
});

test('collaudo C+D R6: due ordini fermi dello stesso cliente = due titoli diversi, con il documento', () => {
  const made = confirmedSent(); const { a } = made; let { s } = made;
  s = newOrder(s, '8101', [['261205', 20]]); const b = lastOrder(s);
  s = P(s, b, { load: { pallets: [pal(s, 'strati', ['261205', 20])], vehicleId: vehicleId(s, M1), epalOut: 1 } });
  s = send(s, [b], 'FA');
  s = act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, M1), active: false });
  s = ISSUE(s, a, '813'); s = ISSUE(s, b, '814');
  const titles = flowAlerts(s, T0, TODAY).filter(x => x.kind === 'scaricare').map(x => x.title);
  assert.deepEqual(titles, ['Da scaricare: Market PROVA Bianchi · DDT 813', 'Da scaricare: Market PROVA Bianchi · fattura 814']);
});
