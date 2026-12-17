/**
 * Flusso completo, pezzo F4 (progetto v4 + correzioni v4.1 punto 1): pedane confermate a versioni e mezzo proposto.
 * - order.prepare con `load`: versione 1 delle pedane (prepared.loads), somme per lotto = righe pronte, prepared.pallets.
 * - order.palletsFix: versione v+1 con il motivo, mai riscritta; prima o dopo la partenza (somme = quantità dell'uscita);
 *   nello stato restano la v1 e le ultime 4, tutte intere nello storico; dalla v6 l'avviso, la v21 si rifiuta (C2).
 * - proposedVehicle: mezzo del piano se attivo, altrimenti l'unico mezzo attivo; mai da un'uscita passata; solo con «noi»;
 *   ATP scaduto o mancante = nessuna proposta, con l'avviso (casi 11, 11b, 11c, 12 della v4). Il mezzo non è mai
 *   obbligatorio alla conferma: si chiede alla partenza (revisione del reparto 17/12, tests/mezzo-alla-partenza.test.ts).
 * - order.palletsFix è solo dell'amministrazione.
 * Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOADS_TOO_MANY_TEXT, orderSheetCode, orderTsSig, type Action, type LoadPallet, type Order, type State } from '../lib/domain.ts';
import { proposedVehicle, vehicleProposal } from '../lib/load-confirm.ts';
import { canRecord, canRecordAction } from '../lib/permissions.ts';
import { archiveNeeds } from '../lib/archive.ts';
import { act, base, check, dispatch, lastOrder, lotId, newOrder, NOW, order, rejects, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const M1 = 'Furgone PROVA 1';
const M2 = 'Furgone PROVA 2';
const P = (s: State, orderId: string, extra: Record<string, unknown> = {}, now = NOW) => act(s, { type: 'order.prepare', orderId, ...extra } as Action, now);
const FIX = (s: State, orderId: string, load: Record<string, unknown>, reason = 'Pedane ricontate (prova)', n?: number, now = NOW) =>
  act(s, { type: 'order.palletsFix', orderId, ...(n !== undefined ? { n } : {}), load, reason } as Action, now);
/** Pedana da [codice lotto, cartoni]. */
const pal = (s: State, k: LoadPallet['k'], ...rows: [string, number][]): LoadPallet => ({ k, r: rows.map(([code, q]) => [lotId(s, code), q]) });
const deactivate = (s: State, name: string) => act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, name), active: false });
/** Un solo mezzo attivo (M1, ATP valido fino a 03/2027). */
const oneVehicle = (s: State) => deactivate(s, M2);
/** Secondo mezzo attivo con l'ATP valido (M2 ha l'ATP scaduto e non conta per la proposta). */
const M3 = 'Furgone PROVA 3';
const secondValid = (s: State) => act(s, { type: 'vehicle.add', vehicle: { name: M3, plate: 'EF789GH', slots: 4, atpClass: 'FRC', atpExpiry: '2027-06' } });

/** Ordine A di Market PROVA Bianchi (consegniamo noi): 00123 L261204 × 60, 00124 L261206 × 10. */
function orderA(): { s: State; a: string } {
  let s = base();
  s = newOrder(s, '8101', [['261204', 60], ['261206', 10]]);
  return { s, a: lastOrder(s) };
}
/** Pedane giuste per A: 1 intera (54) + 1 mista (6 + 10). */
const palletsA = (s: State) => [pal(s, 'intera', ['261204', 54]), pal(s, 'mista', ['261204', 6], ['261206', 10])];

test('pronto con le pedane: versione 1 nello stato, numero delle pedane, dettaglio intero nello storico', () => {
  const { s: s0, a } = orderA();
  const s = P(s0, a, { load: { pallets: palletsA(s0), vehicleId: vehicleId(s0, M1), epalOut: 2, driver: 'Autista PROVA' } });
  const p = order(s, a).prepared!;
  assert.equal(p.pallets, 2);
  assert.equal(p.loads!.length, 1);
  const v1 = p.loads![0];
  assert.equal(v1.v, 1); assert.equal(v1.at, NOW);
  assert.deepEqual(v1.pallets, palletsA(s0));
  assert.equal(v1.vehicleId, vehicleId(s0, M1)); assert.equal(v1.epalOut, 2); assert.equal(v1.driver, 'Autista PROVA');
  assert.equal(v1.reason, undefined);
  const detail = s.audit.at(-1)!.detail;
  assert.match(detail, /su 2 pedane/);
  assert.match(detail, /Pedane v1 \(2\): P1 intera 00123 lotto 261204 × 54; P2 mista 00123 lotto 261204 × 6, 00124 lotto 261206 × 10\. Mezzo Furgone PROVA 1 · AB123CD\. EPAL consegnate 2\. Autista Autista PROVA\./);
  check(s);
});

test('pronto con le pedane: il codice del foglio va anche nella versione 1; «resto» per le pedane a strati', () => {
  const made = orderA(); const { a } = made; let { s } = made;
  s = newOrder(s, '8102', [['261205', 20]]); const b = lastOrder(s);
  const sheet = orderSheetCode(order(s, b));
  s = P(s, b, { load: { pallets: [pal(s, 'strati', ['261205', 20])], vehicleId: vehicleId(s, M1) }, sheet });
  assert.equal(order(s, b).prepared!.loads![0].sheet, sheet);
  assert.match(s.audit.at(-1)!.detail, /Pedane v1 \(1\): P1 resto 00123 lotto 261205 × 20\./);
  assert.equal(order(s, a).prepared, undefined);
});

test('somme sbagliate: rifiuto con lotto, cartoni scritti e cartoni del carico; stato invariato', () => {
  const { s, a } = orderA();
  const load = (pallets: LoadPallet[]) => ({ load: { pallets, vehicleId: vehicleId(s, M1) } });
  rejects(() => P(s, a, load([pal(s, 'intera', ['261204', 54]), pal(s, 'mista', ['261204', 5], ['261206', 10])])), 'Le pedane non tornano con il carico confermato: 261204 59 invece di 60.');
  rejects(() => P(s, a, load([pal(s, 'intera', ['261204', 60])])), 'Le pedane non tornano con il carico confermato: 261206 0 invece di 10.');
  rejects(() => P(s, a, load([...palletsA(s), pal(s, 'mista', ['261207', 3])])), 'Le pedane non tornano con il carico confermato: 261207 3 invece di 0.');
  rejects(() => P(s, a, load([])), 'Pedane: da 1 a 99.');
  rejects(() => P(s, a, load([{ k: 'piena' as LoadPallet['k'], r: [[lotId(s, '261204'), 60]] }, pal(s, 'mista', ['261206', 10])])), 'Pedana 1: tipo non valido (intera, resto o mista).');
  rejects(() => P(s, a, load([pal(s, 'intera', ['261204', 0])])), 'Pedana 1: cartoni, un numero intero da 1 a 99999.');
  rejects(() => P(s, a, load([pal(s, 'mista', ['261204', 30], ['261204', 30]), pal(s, 'mista', ['261206', 10])])), 'Pedana 1: lotto ripetuto, scrivilo una volta sola.');
  rejects(() => P(s, a, load([{ k: 'mista', r: [] }])), 'Pedana 1: scrivi almeno un lotto.');
  rejects(() => P(s, a, { load: { pallets: palletsA(s), vehicleId: vehicleId(s, M1) }, pallets: 3 }), 'Pedane: il numero scritto (3) non torna con le pedane confermate (2).');
  assert.equal(order(s, a).status, 'reserved');
});

test('somme con le righe ridotte: contano solo i cartoni pronti (riga a 0 «Non sta sul mezzo» = nessuna pedana)', () => {
  const { s: s0, a } = orderA();
  const lines = [{ lotId: lotId(s0, '261204'), quantity: 60 }, { lotId: lotId(s0, '261206'), quantity: 0, reason: 'mezzo' }];
  rejects(() => P(s0, a, { lines, load: { pallets: palletsA(s0), vehicleId: vehicleId(s0, M1) } }), 'Le pedane non tornano con il carico confermato: 261206 10 invece di 0.');
  const s = P(s0, a, { lines, load: { pallets: [pal(s0, 'intera', ['261204', 54]), pal(s0, 'strati', ['261204', 6])], vehicleId: vehicleId(s0, M1) } });
  assert.equal(order(s, a).prepared!.pallets, 2);
  check(s);
});

test('intera con cartoni diversi dalla regola dell’articolo: solo un avviso nel dettaglio', () => {
  const { s: s0, a } = orderA();
  const s = P(s0, a, { load: { pallets: [pal(s0, 'intera', ['261204', 50]), pal(s0, 'mista', ['261204', 10], ['261206', 10])], vehicleId: vehicleId(s0, M1) } });
  assert.equal(order(s, a).status, 'prepared');
  assert.match(s.audit.at(-1)!.detail, /Attenzione: P1 intera con 50 cartoni, la pedana di 00123 è di 54\./);
  const s2 = P(s0, a, { load: { pallets: [pal(s0, 'intera', ['261204', 60], ['261206', 10])], vehicleId: vehicleId(s0, M1) } });
  assert.match(s2.audit.at(-1)!.detail, /Attenzione: P1 intera con più articoli: controlla il foglio\./);
});

test('consegniamo noi: mezzo facoltativo alla conferma; mezzo inesistente rifiutato, ATP scaduto solo un avviso', () => {
  const made = orderA(); const { a } = made; const s = secondValid(made.s);
  assert.equal(order(P(s, a, { load: { pallets: palletsA(s) } }), a).prepared!.loads![0].vehicleId, undefined);
  rejects(() => P(s, a, { load: { pallets: palletsA(s), vehicleId: 'mezzo-inesistente' } }), 'Mezzo non trovato o disattivato.');
  assert.match(P(s, a, { load: { pallets: palletsA(s), vehicleId: vehicleId(s, M2) } }).audit.at(-1)!.detail, /ATP del Furgone PROVA 2 scaduto il 30\/11\/2026: alla partenza scegli un altro mezzo\./);
  rejects(() => P(s, a, { load: { pallets: palletsA(s), vehicleId: vehicleId(s, M1), epalOut: 1000 } }), 'EPAL consegnate: un numero intero da 0 a 999.');
  // Senza load il pronto è come prima (pagine di prima): nessun mezzo richiesto.
  assert.equal(order(P(s, a), a).prepared!.loads, undefined);
});

test('caso 11: un solo mezzo attivo, senza piano = M1 proposto e messo dal server', () => {
  const made = orderA(); const { a } = made; let { s } = made; s = oneVehicle(s);
  assert.equal(proposedVehicle(s, order(s, a), TODAY), vehicleId(s, M1));
  s = P(s, a, { load: { pallets: palletsA(s) } });
  assert.equal(order(s, a).prepared!.loads![0].vehicleId, vehicleId(s, M1));
  assert.match(s.audit.at(-1)!.detail, /Mezzo Furgone PROVA 1 · AB123CD \(proposto\)\./);
  check(s);
});

test('caso 11b: ritira il cliente, un solo mezzo attivo = nessun mezzo, salvataggio riuscito', () => {
  let s = oneVehicle(base());
  s = newOrder(s, '8103', [['261205', 20]]); const c = lastOrder(s);
  assert.equal(order(s, c).delivery, 'ritira');
  assert.equal(proposedVehicle(s, order(s, c), TODAY), undefined);
  assert.deepEqual(vehicleProposal(s, order(s, c), TODAY), {});
  s = P(s, c, { load: { pallets: [pal(s, 'strati', ['261205', 20])], epalOut: 1 } });
  const v1 = order(s, c).prepared!.loads![0];
  assert.equal(v1.vehicleId, undefined); assert.equal(v1.epalOut, 1);
  let t = oneVehicle(base()); t = newOrder(t, '8103', [['261205', 20]]); const c2 = lastOrder(t);
  rejects(() => P(t, c2, { load: { pallets: [pal(t, 'strati', ['261205', 20])], vehicleId: vehicleId(t, M1) } }), 'Ritira il cliente: non scegliere un nostro mezzo.');
  check(s);
});

test('caso 11c: l’unico mezzo attivo ha l’ATP scaduto = nessuna proposta, con l’avviso; il pronto si salva con l’avviso', () => {
  const made = orderA(); const { a } = made; let { s } = made; s = deactivate(s, M1);
  assert.equal(proposedVehicle(s, order(s, a), TODAY), undefined);
  assert.deepEqual(vehicleProposal(s, order(s, a), TODAY), { warning: 'ATP del Furgone PROVA 2 scaduto il 30/11/2026: nessun mezzo proposto.' });
  const t = P(s, a, { load: { pallets: palletsA(s) } });
  assert.equal(order(t, a).prepared!.loads![0].vehicleId, undefined);
  assert.match(t.audit.at(-1)!.detail, /Attenzione: ATP del Furgone PROVA 2 scaduto il 30\/11\/2026: nessun mezzo proposto\./);
  // ATP senza scadenza: stessa strada, con l'avviso suo.
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 3', plate: 'EF789GH', slots: 4 } });
  s = deactivate(s, M2);
  assert.deepEqual(vehicleProposal(s, order(s, a), TODAY), { warning: 'Manca la scadenza dell’ATP del Furgone PROVA 3: nessun mezzo proposto.' });
});

test('caso 12: due mezzi attivi e nessun piano = nessuna proposta; con «noi» pronto senza mezzo (si sceglie alla partenza)', () => {
  const made = orderA(); const { a } = made; const s = secondValid(made.s);
  assert.equal(proposedVehicle(s, order(s, a), TODAY), undefined);
  assert.deepEqual(vehicleProposal(s, order(s, a), TODAY), {});
  assert.equal(order(P(s, a, { load: { pallets: palletsA(s) } }), a).prepared!.loads![0].vehicleId, undefined);
});

test('collaudo A+B prova 9: un mezzo con l’ATP valido e un vecchio mezzo attivo con l’ATP scaduto = proposto quello valido', () => {
  const { s, a } = orderA(); // M1 ATP 03/2027, M2 ATP 11/2026: tutti e due attivi
  assert.deepEqual(vehicleProposal(s, order(s, a), TODAY), { vehicleId: vehicleId(s, M1), why: 'unico' });
  const t = P(s, a, { load: { pallets: palletsA(s) } });
  assert.equal(order(t, a).prepared!.loads![0].vehicleId, vehicleId(s, M1));
  assert.match(t.audit.at(-1)!.detail, /Mezzo Furgone PROVA 1 · AB123CD \(proposto\)\./);
  check(t);
  // Tutti i mezzi attivi con l'ATP scaduto o senza scadenza: nessuna proposta, con l'avviso. Revisione del reparto 17/12
  // (#77, punto 4): la conferma si salva lo stesso senza mezzo; il mezzo si chiede alla partenza (tests/mezzo-alla-partenza.test.ts).
  const u = act(deactivate(s, M1), { type: 'vehicle.add', vehicle: { name: M3, plate: 'EF789GH', slots: 4 } });
  assert.deepEqual(vehicleProposal(u, order(u, a), TODAY), { warning: 'Nessun mezzo attivo ha l’ATP valido: nessun mezzo proposto.' });
  const w = check(P(u, a, { load: { pallets: palletsA(u) } }));
  assert.equal(order(w, a).prepared!.loads![0].vehicleId, undefined);
  assert.match(w.audit.at(-1)!.detail, /Attenzione: .*Nessun mezzo attivo ha l’ATP valido: nessun mezzo proposto\./);
  // Piano su un mezzo con l'ATP valido: why = 'piano'.
  const p = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: vehicleId(s, M1), stop: 1 }] });
  assert.deepEqual(vehicleProposal(p, order(p, a), TODAY), { vehicleId: vehicleId(s, M1), why: 'piano' });
});

test('piano del giorno con un mezzo attivo: proposto quello del piano, anche con più mezzi; piano su un mezzo disattivato = ignorato', () => {
  const made = orderA(); const { a } = made; let { s } = made;
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 3', plate: 'EF789GH', slots: 4, atpClass: 'FRC', atpExpiry: '2027-06' } });
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: vehicleId(s, 'Furgone PROVA 3'), stop: 1 }] });
  assert.equal(proposedVehicle(s, order(s, a), TODAY), vehicleId(s, 'Furgone PROVA 3'));
  const t = P(s, a, { load: { pallets: palletsA(s) } });
  assert.equal(order(t, a).prepared!.loads![0].vehicleId, vehicleId(s, 'Furgone PROVA 3'));
  // Piano su un mezzo poi disattivato, e un solo altro mezzo attivo: si propone quello.
  s = deactivate(s, 'Furgone PROVA 3'); s = deactivate(s, M2);
  const o = structuredClone(order(s, a)); o.plan = { day: TODAY, vehicleId: vehicleId(s, 'Furgone PROVA 3'), at: NOW };
  assert.equal(proposedVehicle(s, o, TODAY), vehicleId(s, M1));
});

test('caso 11 della prova sulla carta: uscita 2 dopo il DDT 1, un solo mezzo = M1 di nuovo; mai copiato dall’uscita 1', () => {
  const made = orderA(); const { a } = made; let { s } = made; s = oneVehicle(s);
  const lines = [{ lotId: lotId(s, '261204'), quantity: 60 }, { lotId: lotId(s, '261206'), quantity: 0, reason: 'mezzo' }];
  s = P(s, a, { lines, load: { pallets: [pal(s, 'intera', ['261204', 54]), pal(s, 'strati', ['261204', 6])] } });
  s = send(s, [a]); s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, a).ts!.ref, number: '820', date: TODAY }], source: 'mano' });
  // F6: al numero del documento la merce parte da sola (scarico automatico), con le pedane e il mezzo confermati.
  assert.equal(order(s, a).status, 'partial'); assert.equal(order(s, a).plan, undefined);
  assert.equal(proposedVehicle(s, order(s, a), TODAY), vehicleId(s, M1), 'unico mezzo attivo');
  s = P(s, a, { load: { pallets: [pal(s, 'mista', ['261206', 10])] } });
  assert.equal(order(s, a).prepared!.loads![0].vehicleId, vehicleId(s, M1));
  // Con due mezzi attivi con l'ATP valido e senza piano, il mezzo dell'uscita 1 non si copia.
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Prova (prova)' });
  s = secondValid(s);
  assert.equal(proposedVehicle(s, order(s, a), TODAY), undefined);
  assert.equal(order(P(s, a, { load: { pallets: [pal(s, 'mista', ['261206', 10])] } }), a).prepared!.loads![0].vehicleId, undefined);
  check(s);
});

test('palletsFix prima della partenza: v2 con il motivo, v1 invariata; firma invariata se il numero delle pedane non cambia', () => {
  const made = orderA(); const { a } = made; let { s } = made;
  s = P(s, a, { load: { pallets: palletsA(s), vehicleId: vehicleId(s, M1), epalOut: 2 } });
  s = send(s, [a]);
  const sig = order(s, a).ts!.sig; const v1 = structuredClone(order(s, a).prepared!.loads![0]);
  const swapped = [pal(s, 'mista', ['261204', 6], ['261206', 10]), pal(s, 'intera', ['261204', 54])];
  s = FIX(s, a, { pallets: swapped });
  const loads = order(s, a).prepared!.loads!;
  assert.deepEqual(loads[0], v1, 'v1 invariata');
  assert.equal(loads[1].v, 2); assert.equal(loads[1].reason, 'Pedane ricontate (prova)'); assert.deepEqual(loads[1].pallets, swapped);
  assert.equal(loads[1].vehicleId, vehicleId(s, M1), 'mezzo della versione prima'); assert.equal(loads[1].epalOut, 2);
  assert.equal(orderTsSig(order(s, a)), sig, 'stesso numero di pedane e stesse righe: firma invariata');
  assert.match(s.audit.at(-1)!.detail, /^Ordine Market PROVA Bianchi: pedane dell’uscita 1 corrette\. Motivo: Pedane ricontate \(prova\)\. Pedane v2 \(2\): P1 mista/);
  // Una pedana in più: cambia il numero, cambia la firma (il documento va rifatto).
  s = FIX(s, a, { pallets: [pal(s, 'intera', ['261204', 50]), pal(s, 'strati', ['261204', 10]), pal(s, 'mista', ['261206', 10])] });
  assert.equal(order(s, a).prepared!.pallets, 3);
  assert.notEqual(orderTsSig(order(s, a)), sig);
  assert.match(s.audit.at(-1)!.detail, /Il numero delle pedane è cambiato dopo il passaggio a TeamSystem/);
  check(s);
});

test('palletsFix: motivo obbligatorio, somme controllate, uscita senza pedane rifiutata', () => {
  const made = orderA(); const { a } = made; let { s } = made;
  rejects(() => FIX(s, a, { pallets: palletsA(s) }), 'L’ordine non è pronto: scegli l’uscita partita da correggere.');
  s = P(s, a);
  rejects(() => FIX(s, a, { pallets: palletsA(s) }), 'L’uscita 1 non ha pedane confermate: annulla il pronto e conferma il carico con le pedane.');
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Prova (prova)' });
  s = P(s, a, { load: { pallets: palletsA(s), vehicleId: vehicleId(s, M1) } });
  rejects(() => FIX(s, a, { pallets: palletsA(s) }, ''), 'Motivo della correzione delle pedane: inserisci un valore valido (massimo 300 caratteri).');
  rejects(() => FIX(s, a, { pallets: [pal(s, 'intera', ['261204', 60])] }), 'Le pedane non tornano con il carico confermato: 261206 0 invece di 10.');
  rejects(() => FIX(s, a, { pallets: palletsA(s) }, 'Prova', 7), 'Uscita 7 non trovata in questo ordine.');
});

test('C2: dalla v6 nello stato restano v1 e le ultime 4, tutte intere nello storico; avviso; la v21 si rifiuta', () => {
  const made = orderA(); const { a } = made; let { s } = made;
  s = P(s, a, { load: { pallets: palletsA(s), vehicleId: vehicleId(s, M1) } });
  const v1 = structuredClone(order(s, a).prepared!.loads![0]);
  for (let v = 2; v <= 5; v++) {
    s = FIX(s, a, { pallets: palletsA(s) }, `Correzione ${v} (prova)`);
    assert.doesNotMatch(s.audit.at(-1)!.detail, /Troppe correzioni|versioni intermedie/);
  }
  assert.deepEqual(order(s, a).prepared!.loads!.map(l => l.v), [1, 2, 3, 4, 5]);
  s = FIX(s, a, { pallets: palletsA(s) }, 'Correzione 6 (prova)');
  assert.deepEqual(order(s, a).prepared!.loads!.map(l => l.v), [1, 3, 4, 5, 6]);
  assert.deepEqual(order(s, a).prepared!.loads![0], v1, 'v1 invariata dopo la v6');
  const d6 = s.audit.at(-1)!.detail;
  assert.match(d6, /Pedane v6 \(2\)/); assert.match(d6, /Versioni intermedie nello storico\./); assert.match(d6, /Troppe correzioni: controlla il foglio\./);
  // Nello storico ci sono tutte e sei, ognuna intera.
  for (let v = 1; v <= 6; v++) assert.equal(s.audit.filter(e => e.detail.includes(`Pedane v${v} (2): P1 intera 00123 lotto 261204 × 54; P2 mista 00123 lotto 261204 × 6, 00124 lotto 261206 × 10.`)).length, 1, `v${v} nello storico`);
  for (let v = 7; v <= 20; v++) s = FIX(s, a, { pallets: palletsA(s) }, `Correzione ${v} (prova)`);
  assert.deepEqual(order(s, a).prepared!.loads!.map(l => l.v), [1, 17, 18, 19, 20]);
  rejects(() => FIX(s, a, { pallets: palletsA(s) }), LOADS_TOO_MANY_TEXT);
  assert.equal(LOADS_TOO_MANY_TEXT, 'Troppe correzioni per questa uscita: parlane con Teo.');
  check(s);
});

/** Uscita 1 partita con il DDT 812: A pronto con le pedane, numero, partenza con M1 (sent: [codice lotto, cartoni] partiti). */
function departed(sent?: { lotId: string; quantity: number }[], note?: string): { s: State; a: string } {
  const made = orderA(); const { a } = made; let { s } = made;
  s = P(s, a, { load: { pallets: palletsA(s), vehicleId: vehicleId(s, M1) } });
  // F6: partito come il pronto = scarico automatico al numero; partito diverso dal pronto = partenza a mano (piano B).
  if (sent) s = act(s, { type: 'carichi.update', settings: { autoUnload: false } });
  s = send(s, [a]); s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, a).ts!.ref, number: '812', date: TODAY }], source: 'mano' });
  const quantities = sent?.map(x => ({ lotId: lotId(s, x.lotId), quantity: x.quantity }));
  if (quantities) s = act(s, { type: 'order.dispatch', orderId: a, quantities, note, load: { pallets: 2, epalOut: 2, vehicleId: vehicleId(s, M1) } } as Action);
  return { s, a };
}

test('caso 7: palletsFix dopo la partenza con le somme dell’uscita = v2 salvata; pedane in numero diverso = voce per TeamSystem', () => {
  const made = departed(); const { a } = made; let { s } = made;
  assert.equal(order(s, a).status, 'dispatched');
  const first = () => order(s, a).documents.find(d => d.n === 1)!;
  const v1 = structuredClone(first().prepared!.loads![0]);
  s = FIX(s, a, { pallets: [pal(s, 'mista', ['261204', 6], ['261206', 10]), pal(s, 'intera', ['261204', 54])] }, 'Foglio riletto (prova)', 1);
  assert.deepEqual(first().prepared!.loads!.map(l => l.v), [1, 2]);
  assert.deepEqual(first().prepared!.loads![0], v1);
  assert.match(s.audit.at(-1)!.detail, /pedane dell’uscita 1 corrette dopo la partenza\. Motivo: Foglio riletto \(prova\)\./);
  assert.equal((s.tsFixes ?? []).filter(f => f.kind === 'partito-diverso').length, 0, 'stesso numero di pedane: niente da correggere in TeamSystem');
  // Il mezzo dell'uscita partita non si cambia con le pedane.
  rejects(() => FIX(s, a, { pallets: palletsA(s), vehicleId: vehicleId(s, M2) }, 'Prova', 1), 'Il mezzo dell’uscita 1 è già partito: con le pedane non si cambia.');
  s = FIX(s, a, { pallets: [pal(s, 'intera', ['261204', 54]), pal(s, 'strati', ['261204', 6]), pal(s, 'mista', ['261206', 10])] }, 'Tre pedane (prova)', 1);
  const fix = (s.tsFixes ?? []).filter(f => f.kind === 'partito-diverso');
  assert.equal(fix.length, 1);
  assert.equal(fix[0].text, 'Pedane dell’uscita 1 cambiate dopo la partenza (DDT 812 del 11/12/2026): 2 → 3. Correggi il documento in TeamSystem.');
  // Correzione giro 1 (sim-breve 92): le EPAL registrate alla partenza non seguono le pedane; lo stesso avviso lo ricorda.
  // Qui lo scarico automatico è partito senza EPAL (0): dopo la correzione restano 0, non diventano 3.
  assert.equal(order(s, a).documents.find(d => d.n === 1)!.load!.epalOut, 0, 'le EPAL non cambiano da sole');
  assert.match(s.audit.at(-1)!.detail, /EPAL registrate alla partenza: 0\. Non cambiano da sole: se sono cambiate anche loro, usa «Rettifica EPAL» \(Ordini > Altro\)\./);
  assert.equal(fix[0].orderId, a);
  check(s);
});

test('caso 8: dopo la partenza contano le quantità dell’uscita, non le righe pronte', () => {
  // Uscita con meno del pronto: 261204 parte 50 invece di 60.
  const made = departed([{ lotId: '261204', quantity: 50 }, { lotId: '261206', quantity: 10 }], 'Dieci cartoni restano (prova)'); const { a } = made; let { s } = made;
  rejects(() => FIX(s, a, { pallets: palletsA(s) }, 'Prova', 1), 'Le pedane non tornano con i lotti partiti: 261204 60 invece di 50.');
  s = FIX(s, a, { pallets: [pal(s, 'mista', ['261204', 50], ['261206', 10])] }, 'Come partito (prova)', 1);
  assert.deepEqual(order(s, a).documents[0].prepared!.loads!.map(l => l.v), [1, 2]);
  check(s);
});

test('caso 8 con la correzione dell’uscita: le somme sono quelle di tutti i documenti dell’uscita', () => {
  const made = orderA(); const { a } = made; let { s } = made;
  s = P(s, a, { load: { pallets: palletsA(s), vehicleId: vehicleId(s, M1) } });
  // F6: partenza diversa dal pronto = a mano, con lo scarico automatico spento (piano B).
  s = act(s, { type: 'carichi.update', settings: { autoUnload: false } });
  s = send(s, [a]); s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, a).ts!.ref, number: '812', date: TODAY }], source: 'mano' });
  s = act(s, { type: 'order.dispatch', orderId: a, quantities: [{ lotId: lotId(s, '261204'), quantity: 50 }, { lotId: lotId(s, '261206'), quantity: 10 }], note: 'Dieci dopo (prova)', load: { pallets: 2, epalOut: 2, vehicleId: vehicleId(s, M1) } } as Action);
  s = P(s, a); s = dispatch(s, a, { correctionOf: 1 });
  // Uscita 1 = 50 + 10 (correzione) di 261204 e 10 di 261206: le pedane di prima tornano.
  s = FIX(s, a, { pallets: palletsA(s) }, 'Dopo la correzione (prova)', 1);
  assert.equal(order(s, a).documents[0].prepared!.loads!.at(-1)!.v, 2);
  check(s);
});

test('permessi: palletsFix solo amministrazione; il pronto con le pedane resta anche del laboratorio', () => {
  assert.equal(canRecord('laboratorio', 'order.palletsFix'), false);
  assert.equal(canRecord('amministrazione', 'order.palletsFix'), true);
  assert.equal(canRecordAction('laboratorio', { type: 'order.palletsFix', orderId: 'x', load: { pallets: [] }, reason: 'r' }), false);
  assert.equal(canRecordAction('laboratorio', { type: 'order.prepare', orderId: 'x', load: { pallets: [] } }), true);
});

test('archivio: una correzione delle pedane riporta l’ordine archiviato e i lotti scritti sulle pedane', () => {
  const { s: s0 } = orderA();
  const needs = archiveNeeds({ type: 'order.palletsFix', orderId: 'ordine-archiviato', n: 1, load: { pallets: [{ k: 'mista', r: [['lotto-archiviato', 5], [lotId(s0, '261204'), 3]] }] }, reason: 'Prova' } as Action, s0);
  assert.deepEqual(needs.order, ['ordine-archiviato']);
  assert.deepEqual(needs.lot, ['lotto-archiviato'], 'solo il lotto che non è nello stato');
});

test('stato non valido: pedane malformate nel pronto salvato sono rifiutate da validateState', () => {
  const { s: s0, a } = orderA();
  const s = P(s0, a, { load: { pallets: palletsA(s0), vehicleId: vehicleId(s0, M1) } });
  const bad = (mutate: (o: Order) => void) => { const t = structuredClone(s); mutate(order(t, a)); assert.throws(() => check(t), /Archivio non valido: pronto di un ordine \(pedane\)/); };
  bad(o => { o.prepared!.loads![0].v = 0; });
  bad(o => { (o.prepared!.loads![0].pallets[0] as { k: string }).k = 'piena'; });
  bad(o => { o.prepared!.loads![0].pallets[0].r[0][1] = -1; });
  bad(o => { o.prepared!.loads!.push(structuredClone(o.prepared!.loads![0])); });
  bad(o => { (o.prepared as { loads: unknown }).loads = 'x'; });
});

// ---------------------------------------------------------------------------------------------------------------------
// Prova a caso (seme fisso 20261214): 360 pronti con pedane casuali, giuste o sbagliate di un cartone/lotto. Il dominio
// accetta se e solo se le somme per lotto tornano con le righe pronte; accettato = stato valido, v1 uguale a quella
// scritta, prepared.pallets = numero delle pedane. Poi una catena di correzioni: v1 sempre uguale, al massimo 5 versioni,
// numerazione continua, la 21 rifiutata.
// ---------------------------------------------------------------------------------------------------------------------
function rng(seed: number) { let x = seed >>> 0; return () => { x = (x + 0x6D2B79F5) >>> 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('prova a caso, seme 20261214: 360 pronti con pedane, accettati solo con le somme giuste', () => {
  const r = rng(20261214); const int = (n: number) => Math.floor(r() * n);
  const start = oneVehicle(base());
  const codes = ['261204', '261205', '261206', '261207'];
  let accepted = 0; let refused = 0;
  for (let i = 0; i < 360; i++) {
    const pick = codes.filter(() => r() < 0.6); if (!pick.length) pick.push(codes[int(4)]);
    let s = newOrder(start, '8101', pick.map(c => [c, 1 + int(80)] as [string, number]));
    const a = lastOrder(s); const o = order(s, a);
    // Righe pronte: a volte una riga ridotta con «Mancano in cella» (anche a 0, se non è l'unica).
    const lines: { lotId: string; quantity: number; reason?: string }[] = o.lines.map(l => ({ lotId: l.lotId, quantity: r() < 0.3 ? int(l.quantity) : l.quantity }));
    if (!lines.some(l => l.quantity > 0)) lines[0].quantity = o.lines[0].quantity;
    for (const l of lines) if (l.quantity < o.lines.find(x => x.lotId === l.lotId)!.quantity) l.reason = 'mancano';
    const want = new Map(lines.filter(l => l.quantity > 0).map(l => [l.lotId, l.quantity]));
    // Pedane: ogni lotto diviso in pezzi a caso su 1-5 pedane.
    const count = 1 + int(5); const pallets: LoadPallet[] = Array.from({ length: count }, () => ({ k: (['intera', 'strati', 'mista'] as const)[int(3)], r: [] }));
    for (const [lot, q] of want) { let left = q; while (left > 0) { const take = 1 + int(left); const p = pallets[int(count)]; const row = p.r.find(x => x[0] === lot); if (row) row[1] += take; else p.r.push([lot, take]); left -= take; } }
    let fixed = pallets.filter(p => p.r.length);
    // Errore a caso nel 45% dei casi: un cartone in più o in meno, oppure un lotto in più di un altro ordine.
    const kind = r() < 0.45 ? int(3) : -1;
    if (kind === 0) { const p = fixed[int(fixed.length)]; p.r[0][1] += 1; }
    if (kind === 1) { const p = fixed[int(fixed.length)]; if (p.r[0][1] > 1) p.r[0][1] -= 1; else p.r.splice(0, 1); fixed = fixed.filter(x => x.r.length); }
    if (kind === 2) { const other = codes.map(c => lotId(s, c)).find(id => !want.has(id)); if (other) fixed[0].r.push([other, 1 + int(5)]); }
    const sums = new Map<string, number>(); for (const p of fixed) for (const [lot, q] of p.r) sums.set(lot, (sums.get(lot) ?? 0) + q);
    const ok = fixed.length > 0 && sums.size === want.size && [...want].every(([lot, q]) => sums.get(lot) === q);
    const action = { type: 'order.prepare', orderId: a, lines, load: { pallets: fixed } } as Action;
    let after: State | undefined; let error: unknown;
    try { after = act(s, action); } catch (e) { error = e; }
    if (ok) {
      assert.ok(after, `caso ${i}: somme giuste ma rifiutato (${(error as Error)?.message})`);
      const p = order(after!, a).prepared!;
      assert.deepEqual(p.loads![0].pallets, fixed); assert.equal(p.pallets, fixed.length); assert.equal(p.loads![0].vehicleId, vehicleId(s, M1));
      check(after!); accepted++;
      // Catena di correzioni (un caso su 6): fino alla 21, rifiutata.
      if (i % 6 === 0) {
        s = after!; const total = 2 + int(22);
        for (let v = 2; v <= total; v++) {
          if (v > 20) { rejects(() => FIX(s, a, { pallets: fixed }), LOADS_TOO_MANY_TEXT); break; }
          s = FIX(s, a, { pallets: fixed }, `Correzione ${v} (prova)`);
          const loads = order(s, a).prepared!.loads!;
          assert.deepEqual(loads[0], p.loads![0], `caso ${i}: v1 invariata`);
          assert.deepEqual(loads.map(l => l.v), v <= 5 ? Array.from({ length: v }, (_, k) => k + 1) : [1, v - 3, v - 2, v - 1, v]);
        }
        check(s);
      }
    } else {
      assert.ok(error, `caso ${i}: somme sbagliate ma salvato`);
      assert.match((error as Error).message, /^Le pedane non tornano con il carico confermato: |^Pedane: da 1 a 99\.$/);
      refused++;
    }
  }
  assert.ok(accepted > 100 && refused > 100, `accettati ${accepted}, rifiutati ${refused}`);
});

test('correzione giro 1 (osservatore T3): numero con un anno diverso dalla data del documento rifiutato', () => {
  const made = orderA(); const { a } = made; let { s } = made;
  s = P(s, a, { load: { pallets: palletsA(s), vehicleId: vehicleId(s, M1) } });
  s = send(s, [a]);
  const ref = order(s, a).ts!.ref; const year = TODAY.slice(0, 4); const other = String(Number(year) - 1);
  rejects(() => act(s, { type: 'ts.issue', entries: [{ ref, number: `31/${other}`, date: TODAY }], source: 'mano' }),
    `«31/${other}» ha l’anno ${other}, ma la data del documento è del ${year}: controlla numero e data.`);
  // Giro 2: il controllo guarda il testo senza spazi; due cifre dell'anno prima o dopo sono l'anno, non una serie.
  rejects(() => act(s, { type: 'ts.issue', entries: [{ ref, number: `31 / ${other}`, date: TODAY }], source: 'mano' }),
    `«31 / ${other}» ha l’anno ${other}, ma la data del documento è del ${year}: controlla numero e data.`);
  rejects(() => act(s, { type: 'ts.issue', entries: [{ ref, number: `31/ ${other}`, date: TODAY }], source: 'mano' }),
    `«31/ ${other}» ha l’anno ${other}, ma la data del documento è del ${year}: controlla numero e data.`);
  const yy = other.slice(2); const next = String(Number(year) + 1).slice(2);
  for (const two of [yy, next]) rejects(() => act(s, { type: 'ts.issue', entries: [{ ref, number: `31/${two}`, date: TODAY }], source: 'mano' }),
    `«31/${two}»: «${two}» sembra l’anno 20${two}, ma la data del documento è del ${year}: controlla numero e data.`);
  // Non cambiano: «31 / AAAA» con l'anno giusto si salva come «31»; «31/A» e «31/<anno di adesso a due cifre>» restano serie.
  const same = act(s, { type: 'ts.issue', entries: [{ ref, number: `31 / ${year}`, date: TODAY }], source: 'mano' });
  assert.equal(order(same, a).documents.at(-1)!.doc!.number, '31');
  assert.equal(order(act(s, { type: 'ts.issue', entries: [{ ref, number: `31/${year.slice(2)}`, date: TODAY }], source: 'mano' }), a).documents.at(-1)!.doc!.number, `31/${year.slice(2)}`);
  assert.equal(order(act(s, { type: 'ts.issue', entries: [{ ref, number: '31/A', date: TODAY }], source: 'mano' }), a).documents.at(-1)!.doc!.number, '31/A');
  s = act(s, { type: 'ts.issue', entries: [{ ref, number: `31/${year}`, date: TODAY }], source: 'mano' });
  assert.equal(order(s, a).documents.at(-1)!.doc!.number, '31', 'con l’anno giusto il numero si salva senza «/AAAA»');
});
