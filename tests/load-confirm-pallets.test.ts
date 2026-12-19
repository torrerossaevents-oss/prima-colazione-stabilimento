/**
 * Flusso completo, pezzo F5 (progetto v4, 14/12/2026): pedane e mezzo nella pagina «Conferma del carico».
 * - Pedane proposte da shipmentPalletPlan (come il foglio): le somme per lotto tornano sempre con quello che parte.
 * - Pedane scritte a mano: somme sbagliate = problema con la stessa frase del dominio (pulsante spento nella pagina).
 * - Mezzo: con «consegniamo noi» il mezzo proposto (proposedVehicle) è già scelto; un solo mezzo attivo = già scelto;
 *   con «ritira» nessun mezzo; senza proposta si salva senza mezzo: si sceglie alla partenza (revisione 17/12).
 * - Porta: quello che la pagina lascia salvare, il dominio lo accetta; quello che la pagina ferma per le somme, il dominio
 *   lo rifiuta con la stessa frase (prova a caso con seme fisso, 360 casi).
 * Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { type Action, type DomainError, type State } from '../lib/domain.ts';
import { allOpenLines, buildConfirm, buildLoad, emptyDraft, fillDraft, loadBlockers, loadedOf, palletsDraftOf, proposeLoadPallets, seedDraft, withLoad, type ConfirmDraft, type LoadDraft } from '../lib/load-confirm.ts';
import { act, base, check, lastOrder, lotId, newOrder, order, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const run = (s: State, action: Action) => check(act(s, action));
/** Base con un solo mezzo attivo (il secondo disattivato). */
const oneVehicle = (s: State) => act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, 'Furgone PROVA 2'), active: false } as Action);
/** Secondo mezzo attivo con l'ATP valido (il Furgone PROVA 2 ha l'ATP scaduto e non conta per la proposta). */
const secondValid = (s: State) => act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 3', plate: 'EF789GH', slots: 4, atpClass: 'FRC', atpExpiry: '2027-06' } } as Action);
const loaded = (s: State, id: string) => loadedOf({ lines: allOpenLines(order(s, id)) });

test('proposta: 70 cartoni dello stesso articolo = 1 intera + 1 resto, lotti FEFO, somme giuste', () => {
  let s = base(); s = newOrder(s, '8101', [['261204', 30], ['261205', 40]]); const a = lastOrder(s);
  const pallets = proposeLoadPallets(s, order(s, a), loaded(s, a));
  assert.deepEqual(pallets, [{ k: 'intera', r: [[lotId(s, '261204'), 30], [lotId(s, '261205'), 24]] }, { k: 'strati', r: [[lotId(s, '261205'), 16]] }]);
  const res = buildLoad(s, order(s, a), {}, loaded(s, a), TODAY);
  assert.equal(res.proposed, true);
  assert.deepEqual(res.sums.map(x => [x.code, x.got, x.want]), [['261204', 30, 30], ['261205', 40, 40]]);
  assert.equal(res.epalOut, 2, 'EPAL proposte = pedane');
});

test('mezzo: due mezzi attivi senza piano = nessuna proposta e pedane pronte senza mezzo; scelto = con il mezzo', () => {
  let s = secondValid(base()); s = newOrder(s, '8101', [['261204', 10]]); const a = lastOrder(s);
  const res = buildLoad(s, order(s, a), {}, loaded(s, a), TODAY);
  assert.deepEqual(res.problems, []);
  assert.deepEqual(res.load, { pallets: [{ k: 'strati', r: [[lotId(s, '261204'), 10]] }], epalOut: 1 });
  const ok = buildLoad(s, order(s, a), { vehicleId: vehicleId(s, 'Furgone PROVA 1') }, loaded(s, a), TODAY);
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.load, { pallets: [{ k: 'strati', r: [[lotId(s, '261204'), 10]] }], vehicleId: vehicleId(s, 'Furgone PROVA 1'), epalOut: 1 });
  const expired = buildLoad(s, order(s, a), { vehicleId: vehicleId(s, 'Furgone PROVA 2') }, loaded(s, a), TODAY);
  assert.deepEqual(expired.problems, [], 'l’ATP si controlla alla partenza');
  assert.deepEqual(expired.warnings, ['ATP del Furgone PROVA 2 scaduto il 30/11/2026: alla partenza scegli un altro mezzo.']);
});

test('un solo mezzo attivo: già scelto; ritira: nessun mezzo; ATP dell’unico mezzo scaduto: avviso e nessuna proposta (11c)', () => {
  let s = oneVehicle(base()); s = newOrder(s, '8101', [['261204', 10]]); const a = lastOrder(s);
  const res = buildLoad(s, order(s, a), {}, loaded(s, a), TODAY);
  assert.equal(res.vehicle.value, vehicleId(s, 'Furgone PROVA 1'), 'il mezzo proposto è già scelto');
  assert.deepEqual(res.problems, []);
  s = newOrder(s, '8103', [['261205', 5]]); const c = lastOrder(s);
  const r = buildLoad(s, order(s, c), {}, loaded(s, c), TODAY);
  assert.equal(r.vehicle.mode, 'ritira'); assert.equal(r.vehicle.value, ''); assert.deepEqual(r.problems, []);
  assert.equal(r.load!.vehicleId, undefined);
  // 11c: l'unico mezzo attivo ha l'ATP scaduto (giorno dopo la fine di marzo 2027).
  const later = buildLoad(s, order(s, a), {}, loaded(s, a), '2027-04-02');
  assert.deepEqual(later.problems, []);
  assert.deepEqual(later.warnings, ['ATP del Furgone PROVA 1 scaduto il 31/03/2027: nessun mezzo proposto.']);
});

test('collaudo A+B prova 9: un mezzo con l’ATP valido e un vecchio mezzo attivo con l’ATP scaduto = già scelto quello valido', () => {
  let s = base(); s = newOrder(s, '8101', [['261204', 10]]); const a = lastOrder(s);
  const res = buildLoad(s, order(s, a), {}, loaded(s, a), TODAY);
  assert.equal(res.vehicle.value, vehicleId(s, 'Furgone PROVA 1'));
  assert.equal(res.vehicle.proposal.why, 'unico');
  assert.equal(res.vehicle.choices.length, 2, 'il vecchio mezzo resta nella tendina');
  assert.deepEqual(res.problems, []);
});

test('pedane a mano: somme sbagliate = la frase del dominio, e il dominio rifiuta con la stessa frase', () => {
  let s = oneVehicle(base()); s = newOrder(s, '8101', [['261204', 30], ['261205', 20]]); const a = lastOrder(s);
  const id4 = lotId(s, '261204'); const id5 = lotId(s, '261205');
  const draft: ConfirmDraft = { ...fillDraft(emptyDraft(), order(s, a)), load: { pallets: [{ k: 'mista', r: [{ lotId: id4, q: '30' }, { lotId: id5, q: '19' }] }] } };
  const text = 'Le pedane non tornano con il carico confermato: 261205 19 invece di 20.';
  const { built, problems } = buildConfirm(s, order(s, a), draft, 'amministrazione', TODAY);
  assert.equal(built, undefined);
  assert.deepEqual(problems, [{ text, code: 'load' }]);
  assert.deepEqual(loadBlockers(s, order(s, a), draft, 'amministrazione', TODAY), [text]);
  // Stessa azione mandata a mano al dominio: stessa frase.
  const ok = buildConfirm(s, order(s, a), { ...draft, load: { pallets: [{ k: 'mista', r: [{ lotId: id4, q: '30' }, { lotId: id5, q: '20' }] }] } }, 'amministrazione', TODAY).built!;
  const wrong = { ...ok.action, load: { ...ok.action.load!, pallets: [{ k: 'mista' as const, r: [[id4, 30], [id5, 19]] as [string, number][] }] } };
  assert.throws(() => act(s, wrong), (e: DomainError) => e.message === text);
  const saved = run(s, ok.action);
  assert.deepEqual(order(saved, a).prepared!.loads!.map(l => [l.v, l.pallets, l.vehicleId, l.epalOut]), [[1, [{ k: 'mista', r: [[id4, 30], [id5, 20]] }], vehicleId(s, 'Furgone PROVA 1'), 1]]);
  assert.equal(order(saved, a).prepared!.pallets, 1);
});

test('pedane a mano: pedana vuota, lotto mancante, cartoni a zero, lotto ripetuto, EPAL sbagliate', () => {
  let s = oneVehicle(base()); s = newOrder(s, '8101', [['261204', 10]]); const a = lastOrder(s); const id4 = lotId(s, '261204');
  const problems = (load: LoadDraft) => buildLoad(s, order(s, a), load, loaded(s, a), TODAY).problems;
  assert.deepEqual(problems({ pallets: [] }), ['Scrivi almeno una pedana.']);
  assert.deepEqual(problems({ pallets: [{ k: 'strati', r: [{ lotId: id4, q: '10' }] }, { k: 'strati', r: [] }] }), ['P2 è vuota: scrivi un lotto oppure togli la pedana.']);
  assert.deepEqual(problems({ pallets: [{ k: 'strati', r: [{ lotId: '', q: '10' }] }] }), ['P1: scegli il lotto.']);
  assert.deepEqual(problems({ pallets: [{ k: 'strati', r: [{ lotId: id4, q: '0' }] }] }), ['P1: scrivi i cartoni del lotto 261204.']);
  assert.deepEqual(problems({ pallets: [{ k: 'strati', r: [{ lotId: id4, q: '5' }, { lotId: id4, q: '5' }] }] }), ['P1: lotto 261204 scritto due volte, scrivilo una volta sola.']);
  assert.deepEqual(problems({ epalOut: '1000' }), ['EPAL consegnate: un numero intero da 0 a 999.']);
  assert.deepEqual(problems({ epalOut: '' }), [], 'EPAL vuote = non scritte');
  assert.equal(buildLoad(s, order(s, a), { epalOut: '' }, loaded(s, a), TODAY).load!.epalOut, undefined);
});

test('avvisi: pedana intera fuori regola (stessa frase del dominio) e più pedane dei posti del mezzo', () => {
  let s = oneVehicle(base()); s = newOrder(s, '8101', [['261204', 50]]); const a = lastOrder(s); const id4 = lotId(s, '261204');
  const nine = Array.from({ length: 9 }, (_, i) => ({ k: 'strati' as const, r: [{ lotId: id4, q: i < 8 ? '5' : '10' }] }));
  const res = buildLoad(s, order(s, a), { pallets: [{ k: 'intera', r: [{ lotId: id4, q: '50' }] }] }, loaded(s, a), TODAY);
  assert.deepEqual(res.warnings, ['P1 intera con 50 cartoni, la pedana di 00123 è di 54.']);
  assert.deepEqual(res.problems, []);
  assert.deepEqual(buildLoad(s, order(s, a), { pallets: nine }, loaded(s, a), TODAY).warnings, ['Il Furgone PROVA 1 ha 8 posti pedana: le pedane sono 9.']);
  const saved = run(s, { type: 'order.prepare', orderId: a, lines: allOpenLines(order(s, a)), load: res.load! });
  assert.match(saved.audit.at(-1)!.detail ?? '', /Attenzione: P1 intera con 50 cartoni, la pedana di 00123 è di 54\./);
});

test('conferma con righe cambiate: la proposta segue le righe (riga a 0, lotto diverso, cartoni in più)', () => {
  let s = oneVehicle(base()); s = newOrder(s, '8101', [['261204', 30], ['261205', 20]]); const a = lastOrder(s);
  const id4 = lotId(s, '261204'); const id5 = lotId(s, '261205');
  const d = withLoad(fillDraft(emptyDraft(), order(s, a)));
  d.rows[id5] = { q: '0', reason: 'mezzo', note: '' };
  d.rows[id4] = { q: '32', reason: '', note: '', agreed: true };
  const { built, problems } = buildConfirm(s, order(s, a), d, 'amministrazione', TODAY);
  assert.deepEqual(problems, []);
  assert.deepEqual(built!.action.load!.pallets, [{ k: 'strati', r: [[id4, 32]] }]);
  const saved = run(s, built!.action);
  assert.deepEqual(order(saved, a).prepared!.loads![0].pallets, [{ k: 'strati', r: [[id4, 32]] }]);
});

test('«Correggi la conferma»: la bozza riparte dalle pedane, dal mezzo e dalle EPAL di prima', () => {
  let s = oneVehicle(base()); s = newOrder(s, '8101', [['261204', 30]]); const a = lastOrder(s); const id4 = lotId(s, '261204');
  s = run(s, { type: 'order.prepare', orderId: a, lines: allOpenLines(order(s, a)), load: { pallets: [{ k: 'strati', r: [[id4, 20]] }, { k: 'strati', r: [[id4, 10]] }], vehicleId: vehicleId(s, 'Furgone PROVA 1'), epalOut: 1, driver: 'Autista PROVA' } });
  const seed = seedDraft(order(s, a).prepared!, s);
  assert.deepEqual(seed.load, { pallets: palletsDraftOf([{ k: 'strati', r: [[id4, 20]] }, { k: 'strati', r: [[id4, 10]] }]), vehicleId: vehicleId(s, 'Furgone PROVA 1'), epalOut: '1', driver: 'Autista PROVA' });
  const s2 = run(s, { type: 'order.unprepare', orderId: a, reason: 'Correzione della conferma del carico' });
  const { built } = buildConfirm(s2, order(s2, a), seed, 'amministrazione', TODAY);
  assert.deepEqual(built!.action.load, { pallets: [{ k: 'strati', r: [[id4, 20]] }, { k: 'strati', r: [[id4, 10]] }], vehicleId: vehicleId(s, 'Furgone PROVA 1'), epalOut: 1, driver: 'Autista PROVA' });
  run(s2, built!.action);
});

test('bozza senza pedane (prove di prima): nessun campo load; withLoad = «Come proposto»', () => {
  let s = secondValid(base()); s = newOrder(s, '8101', [['261204', 10]]); const a = lastOrder(s);
  assert.equal(buildConfirm(s, order(s, a), fillDraft(emptyDraft(), order(s, a)), 'amministrazione', TODAY).built!.action.load, undefined);
  assert.deepEqual(withLoad(emptyDraft()).load, {});
  const lab = buildConfirm(s, order(s, a), withLoad(fillDraft(emptyDraft(), order(s, a))), 'laboratorio', TODAY);
  assert.deepEqual(lab.problems, [], 'il mezzo si sceglie alla partenza');
});

/** Generatore con seme fisso (mulberry32). */
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('prova a caso (seme 20261215, 360 casi): la pagina lascia salvare ⇔ il dominio accetta; somme sbagliate rifiutate con la stessa frase', () => {
  const r = rng(20261215); const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const start = oneVehicle(base());
  let accepted = 0; let blocked = 0;
  for (let i = 0; i < 360; i++) {
    let s = start;
    const lots = ['261204', '261205', '261206', '261207'].filter(() => r() < 0.6); if (!lots.length) lots.push('261204');
    const customerCode = pick(['8101', '8102', '8103']);
    s = newOrder(s, customerCode, lots.map(l => [l, 1 + Math.floor(r() * 100)] as [string, number]));
    const a = lastOrder(s); const o = order(s, a);
    const d = withLoad(fillDraft(emptyDraft(), o));
    for (const l of o.lines) if (r() < 0.3) d.rows[l.lotId] = { q: String(Math.floor(r() * (l.quantity - l.shipped))), reason: 'mancano', note: '' };
    const first = buildConfirm(s, o, d, 'amministrazione', TODAY);
    if (!first.built) { assert.ok(first.problems.every(p => p.code !== 'load'), `caso ${i}: ${first.problems.map(p => p.text)}`); continue; }
    // Pedane: proposta, poi a volte scritte a mano con un cartone spostato o tolto.
    const want = loadedOf(first.built.action);
    const pallets = palletsDraftOf(proposeLoadPallets(s, o, want));
    const mode = pick(['proposta', 'spostato', 'tolto']);
    if (mode !== 'proposta' && pallets.length) {
      const p = pick(pallets); const row = pick(p.r);
      if (mode === 'tolto' && Number(row.q) > 1) row.q = String(Number(row.q) - 1);
      if (mode === 'spostato') { const other = pick(pallets); if (other !== p && Number(row.q) > 1) { row.q = String(Number(row.q) - 1); const same = other.r.find(x => x.lotId === row.lotId); if (same) same.q = String(Number(same.q) + 1); else other.r.push({ lotId: row.lotId, q: '1' }); } }
    }
    const draft: ConfirmDraft = { ...d, load: mode === 'proposta' ? {} : { pallets } };
    const { built, problems } = buildConfirm(s, o, draft, 'amministrazione', TODAY);
    const sums = new Map<string, number>(); for (const p of pallets) for (const x of p.r) sums.set(x.lotId, (sums.get(x.lotId) ?? 0) + Number(x.q));
    const sumsOk = mode === 'proposta' || [...new Set([...sums.keys(), ...want.keys()])].every(id => sums.get(id) === want.get(id));
    if (built) {
      assert.ok(sumsOk, `caso ${i}: la pagina lascia salvare somme sbagliate`);
      const saved = run(s, built.action);
      const v1 = order(saved, a).prepared!.loads![0];
      const got = new Map<string, number>(); for (const p of v1.pallets) for (const [id, q] of p.r) got.set(id, (got.get(id) ?? 0) + q);
      assert.deepEqual([...got].sort(), [...want].sort(), `caso ${i}: v1 uguale a quello che parte`);
      assert.equal(v1.vehicleId, customerCode === '8103' ? undefined : vehicleId(s, 'Furgone PROVA 1'), `caso ${i}: un solo mezzo attivo = già scelto`);
      accepted++;
    } else {
      assert.equal(sumsOk, false, `caso ${i}: fermato senza motivo: ${problems.map(p => p.text)}`);
      assert.equal(problems.length, 1); assert.match(problems[0].text, /^Le pedane non tornano con il carico confermato: /);
      // Stessa azione senza il controllo della pagina: il dominio rifiuta con la stessa frase.
      const ok = buildConfirm(s, o, { ...d, load: {} }, 'amministrazione', TODAY).built!;
      const raw = { ...ok.action, load: { ...ok.action.load!, pallets: pallets.map(p => ({ k: p.k, r: p.r.map(x => [x.lotId, Number(x.q)] as [string, number]) })) } };
      assert.throws(() => act(s, raw), (e: DomainError) => e.message === problems[0].text, `caso ${i}`);
      blocked++;
    }
  }
  assert.ok(accepted > 150 && blocked > 50, `casi salvati ${accepted}, fermati ${blocked}`);
});
