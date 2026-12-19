/**
 * Flusso completo, pezzo F3 (progetto v4 + correzioni v4.1): la bozza della pagina «Conferma del carico» diventa l'azione
 * order.prepare (lib/load-confirm.ts). Ogni azione costruita deve passare dal dominio senza errori: la pagina dice prima,
 * con le stesse parole, quello che il server rifiuterebbe. Casi del criterio di F3: «Parte al prossimo giro» = 0 con
 * 'mezzo'; cartone rotto con la domanda e lo scarto compilato (2 azioni); R6 codice vecchio → ristampa; R4 frasi esatte;
 * laboratorio senza campi dell'amministrazione. In fondo una prova a caso con seme fisso (400 bozze). Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, checkSheetCode, DomainError, openBroken, orderSheetCode, type Action, type State } from '../lib/domain.ts';
import { canRecordAction } from '../lib/permissions.ts';
import { brokenScrapAction, brokenToScrap, buildConfirm, clearStoredDraft, DRAFT_STORE_MAX_MS, DRAFT_STORE_PREFIX, EXTRA_NOT_FREE_TEXT, emptyDraft, fillDraft, lotChoices, lotInProductionText, otherRowsTaken, readStoredDraft, seedDraft, sheetStatus, storeDraft, type ConfirmDraft, type RowDraft } from '../lib/load-confirm.ts';
import { act, base, check, lastOrder, lotId, newOrder, NOW, order, TODAY } from './helpers/carichi-prova.ts';

const draftOf = (rows: Record<string, Partial<RowDraft>>, extra: Partial<ConfirmDraft> = {}): ConfirmDraft => ({ ...emptyDraft(), ...extra, rows: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, { q: '', reason: '', note: '', ...v }])) });
const R = (s: State) => (id: string) => `R·${s.lots.find(l => l.id === id)?.code}`;

/**
 * 00123: 261204 (200), 261205 (100). A = Market: 261204 × 30, 261205 × 20. B = Bar: 261205 × 70 (261205 tutto prenotato).
 * 00124: 261206 (100, 95 bloccati) è in produzione oggi; 261201 (50). C = Forno: 261201 × 10, 261204 × 5.
 */
function scene(): { s: State; a: string; b: string; c: string } {
  let s = base();
  const p124 = s.products.find(p => p.code === '00124')!.id;
  s = act(s, { type: 'lot.receive', lot: { productId: p124, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 50 } });
  s = newOrder(s, '8101', [['261204', 30], ['261205', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261205', 70]]); const b = lastOrder(s);
  s = newOrder(s, '8103', [['261201', 10], ['261204', 5]]); const c = lastOrder(s);
  s = act(s, { type: 'production.start', code: '00124', operator: 'Operatore PROVA', ident: 'P1', lotCode: '261206', expiry: '2027-12-06' });
  // Blocco dopo l'avvio: dal 18/12/2026 un lotto FERMO non si avvia a mano (PR #91); lo stato della scena è lo stesso.
  s = act(s, { type: 'lot.block', lotId: lotId(s, '261206'), blocked: 95 });
  return { s, a, b, c };
}
const run = (s: State, action: Action) => check(act(s, action));

test('«Tutto come da foglio» nella bozza: righe piene, nessun campo in più', () => {
  const { s, a } = scene();
  const { built, problems } = buildConfirm(s, order(s, a), fillDraft(emptyDraft(), order(s, a)), 'amministrazione', TODAY);
  assert.deepEqual(problems, []);
  assert.deepEqual(built!.action, { type: 'order.prepare', orderId: a, lines: [{ lotId: lotId(s, '261204'), quantity: 30 }, { lotId: lotId(s, '261205'), quantity: 20 }] });
  assert.equal(built!.partial, false);
  run(s, built!.action);
});

test('«Parte al prossimo giro» = riga a 0 con il motivo «mezzo»', () => {
  const { s, a } = scene();
  const d = fillDraft(emptyDraft(), order(s, a)); d.rows[lotId(s, '261205')] = { q: '0', reason: 'mezzo', note: '' };
  const { built } = buildConfirm(s, order(s, a), d, 'amministrazione', TODAY);
  assert.deepEqual(built!.action.lines![1], { lotId: lotId(s, '261205'), quantity: 0, reason: 'mezzo' });
  assert.equal(built!.partial, true);
  const after = run(s, built!.action);
  assert.deepEqual(order(after, a).prepared!.lines.map(l => [l.quantity, l.open, l.reason]), [[30, 30, undefined], [0, 20, 'mezzo']]);
});

test('righe ridotte: senza motivo, «Altro» senza nota e campo vuoto si dicono con il numero della riga', () => {
  const { s, a } = scene(); const id4 = lotId(s, '261204'); const id5 = lotId(s, '261205');
  let r = buildConfirm(s, order(s, a), draftOf({ [id4]: { q: '25' }, [id5]: { q: '' } }), 'amministrazione', TODAY, R(s));
  assert.deepEqual(r.problems.map(p => p.text), ['R·261204: mancano 5 cartoni, scegli il motivo.', 'R·261205: scrivi i cartoni presi del lotto 261205 (0 se non è stato preso).']);
  r = buildConfirm(s, order(s, a), draftOf({ [id4]: { q: '25', reason: 'altro' }, [id5]: { q: '20' } }), 'amministrazione', TODAY, R(s));
  assert.deepEqual(r.problems.map(p => p.text), ['R·261204: con «Altro» scrivi il motivo.']);
});

test('lotto diverso per tutta la riga: lo scambio passa dal dominio; chi perde merce va accettato', () => {
  const { s, a, b } = scene(); const id4 = lotId(s, '261204'); const id5 = lotId(s, '261205');
  // Il magazziniere ha preso 261205 × 30 al posto di 261204: 261205 è tutto prenotato (A 20 + B 70, liberi 10).
  const d = draftOf({ [id4]: { q: '0', other: { lotId: id5, q: '30' } }, [id5]: { q: '20' } });
  let r = buildConfirm(s, order(s, a), d, 'amministrazione', TODAY, R(s));
  assert.deepEqual(r.problems.map(p => p.code), ['losers']);
  r = buildConfirm(s, order(s, a), { ...d, accept: true }, 'amministrazione', TODAY, R(s));
  assert.deepEqual(r.built!.losers, [{ orderId: b, customer: 'Bar PROVA Rossi', quantity: 20, ready: false }]);
  assert.deepEqual(r.built!.action.swaps, [{ fromLotId: id4, toLotId: id5, quantity: 30 }]);
  assert.deepEqual(r.built!.action.lines, [{ lotId: id5, quantity: 50 }]);
  assert.deepEqual(r.built!.action.accept, [b]);
  const after = run(s, r.built!.action);
  assert.deepEqual(order(after, a).lines.map(l => [l.lotId, l.quantity]), [[id5, 50]]);
  assert.equal(order(after, a).status, 'prepared');
});

test('lotto diverso per una parte: 6 del lotto scritto e 4 di un altro', () => {
  const sc = scene(); const a = sc.a; let s = sc.s; const id4 = lotId(s, '261204'); const id5 = lotId(s, '261205');
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 40 } });
  const id10 = lotId(s, '261210');
  const d = draftOf({ [id4]: { q: '26', other: { lotId: id10, q: '4' } }, [id5]: { q: '20' } });
  const { built, problems } = buildConfirm(s, order(s, a), d, 'amministrazione', TODAY);
  assert.deepEqual(problems, []);
  assert.deepEqual(built!.action.lines, [{ lotId: id4, quantity: 26 }, { lotId: id5, quantity: 20 }, { lotId: id10, quantity: 4 }]);
  assert.equal(built!.losers.length, 0);
  const after = run(s, built!.action);
  assert.deepEqual(order(after, a).prepared!.lines.map(l => [l.quantity, l.open]), [[26, 26], [20, 20], [4, 4]]);
});

test('R4: lotto ancora in produzione, frase esatta e nessuna azione', () => {
  const { s, c } = scene(); const id1 = lotId(s, '261201'); const id6 = lotId(s, '261206');
  const choices = lotChoices(s, id1, TODAY);
  assert.deepEqual(choices.map(x => [x.lot.code, x.free, x.inProduction]), [['261206', 5, true]]);
  const { built, problems } = buildConfirm(s, order(s, c), draftOf({ [id1]: { q: '0', other: { lotId: id6, q: '10' } }, [lotId(s, '261204')]: { q: '5' } }), 'amministrazione', TODAY);
  assert.equal(built, undefined);
  assert.deepEqual(problems, [{ text: lotInProductionText('261206'), lotId: id1, code: 'lot-in-production' }]);
  assert.equal(problems[0].text, 'Il lotto 261206 è ancora in produzione: si carica solo merce di lavorazioni chiuse. Chiudi la lavorazione, falli partire dopo oppure segna da chiarire.');
  // Il server dice lo stesso (F1).
  assert.throws(() => act(s, { type: 'order.prepare', orderId: c, swaps: [{ fromLotId: id1, toLotId: id6, quantity: 10 }], lines: [{ lotId: lotId(s, '261204'), quantity: 5 }, { lotId: id6, quantity: 10 }] }), (e: DomainError) => e.code === 'lot-in-production' && e.message === problems[0].text);
  // «Falli partire dopo»: la riga del lotto proposto ridotta con «Mancano in cella».
  const later = buildConfirm(s, order(s, c), draftOf({ [id1]: { q: '0', reason: 'mancano' }, [lotId(s, '261204')]: { q: '5' } }), 'amministrazione', TODAY);
  assert.deepEqual(later.built!.action.lines, [{ lotId: id1, quantity: 0, reason: 'mancano' }, { lotId: lotId(s, '261204'), quantity: 5 }]);
  run(s, later.built!.action);
});

test('R4: cartoni in più che sono di altri ordini, poi in più liberi con e senza «cliente d’accordo»', () => {
  const { s, a } = scene(); const id4 = lotId(s, '261204'); const id5 = lotId(s, '261205');
  let r = buildConfirm(s, order(s, a), draftOf({ [id4]: { q: '30' }, [id5]: { q: '35', agreed: true } }), 'amministrazione', TODAY, R(s));
  assert.deepEqual(r.problems, [{ text: `R·261205: ${EXTRA_NOT_FREE_TEXT}`, lotId: id5, code: 'extra-not-free' }]);
  assert.equal(EXTRA_NOT_FREE_TEXT, 'Sono cartoni di altri ordini: toglili dal camion oppure segna da chiarire.');
  r = buildConfirm(s, order(s, a), draftOf({ [id4]: { q: '32' }, [id5]: { q: '20' } }), 'amministrazione', TODAY, R(s));
  assert.deepEqual(r.problems.map(p => p.text), ['R·261204: 2 cartoni in più del dovuto. Si salvano solo con «cliente d’accordo».']);
  r = buildConfirm(s, order(s, a), draftOf({ [id4]: { q: '32', agreed: true }, [id5]: { q: '20' } }), 'amministrazione', TODAY, R(s));
  assert.deepEqual(r.built!.action.extra, [{ lotId: id4, quantity: 2, agreed: true }]);
  const after = run(s, r.built!.action);
  assert.equal(order(after, a).lines.find(l => l.lotId === id4)!.quantity, 32);
});

test('cartone rotto: domanda obbligatoria, poi lo scarto compilato (2 azioni); con No il resto si chiude', () => {
  for (const later of ['si', 'no'] as const) {
    const { s, a, b } = scene(); const id4 = lotId(s, '261204'); const id5 = lotId(s, '261205');
    const rows = { [id4]: { q: '29', reason: 'altro' as const, note: 'Cartone rotto in cella (prova)' }, [id5]: { q: '20' } };
    const ask = buildConfirm(s, order(s, a), draftOf(rows), 'amministrazione', TODAY, R(s));
    assert.deepEqual(ask.problems.map(p => p.text), ['R·261204: cartone rotto, il cliente lo vuole dopo? Scegli Sì o No.']);
    const { built } = buildConfirm(s, order(s, a), draftOf({ ...rows, [id4]: { ...rows[id4], later } }), 'amministrazione', TODAY, R(s));
    assert.deepEqual(built!.action.broken, [{ lotId: id4, quantity: 1, later: later === 'si' }]);
    assert.equal(built!.brokenDecided, 1);
    const s1 = run(s, built!.action);
    const entries = brokenToScrap(order(s1, a), 'amministrazione');
    assert.deepEqual(entries, [{ n: 1, lotId: id4, quantity: 1, decide: false }]);
    const scrap = brokenScrapAction(order(s1, a), entries[0], { responsible: 'Ufficio PROVA', reason: '' });
    assert.deepEqual(scrap.action, { type: 'lot.scrap', lotId: id4, quantity: 1, fromBlocked: false, reason: 'Cartone rotto al carico: ordine Market PROVA Bianchi, uscita 1', responsible: 'Ufficio PROVA', brokenOf: { orderId: a, n: 1 } });
    const s2 = run(s1, scrap.action!);
    assert.deepEqual(openBroken(order(s2, a)), []);
    assert.equal(s2.lots.find(l => l.id === id4)!.quantity, 199);
    assert.deepEqual(order(s2, b).lines, order(s, b).lines, 'l’altro cliente non cambia');
    assert.equal((order(s2, a).toProduce ?? []).reduce((t, x) => t + x.quantity, 0), later === 'si' ? 1 : 0);
  }
});

test('laboratorio: cartone rotto «da decidere» senza domanda né scarto; lotto diverso e cartoni in più no', () => {
  const { s, a } = scene(); const id4 = lotId(s, '261204'); const id5 = lotId(s, '261205');
  const { built } = buildConfirm(s, order(s, a), draftOf({ [id4]: { q: '29', reason: 'altro', note: 'cartone rotto' }, [id5]: { q: '20' } }), 'laboratorio', TODAY);
  assert.deepEqual(built!.action.broken, [{ lotId: id4, quantity: 1, decide: true }]);
  assert.equal(built!.brokenDecided, 0);
  assert.ok(canRecordAction('laboratorio', built!.action));
  const s1 = run(s, built!.action);
  assert.deepEqual(brokenToScrap(order(s1, a), 'laboratorio'), [], 'niente finestra di scarto per il laboratorio');
  // L'amministrazione risponde dalla voce delle mancanze: senza Sì/No niente azione; con No lo scarto chiude il cartone.
  const entry = openBroken(order(s1, a))[0];
  assert.equal(entry.decide, true);
  assert.equal(brokenScrapAction(order(s1, a), entry, { responsible: 'Ufficio PROVA', reason: '' }).error, 'Il cliente lo vuole dopo? Scegli Sì o No.');
  assert.equal(brokenScrapAction(order(s1, a), entry, { responsible: ' ', reason: '', later: 'no' }).error, 'Scrivi chi registra lo scarto.');
  const answer = brokenScrapAction(order(s1, a), entry, { responsible: 'Ufficio PROVA', reason: '', later: 'no' });
  assert.deepEqual(answer.action!.brokenOf, { orderId: a, n: 1, later: false });
  const s2 = run(s1, answer.action!);
  assert.deepEqual(openBroken(order(s2, a)), []);
  for (const rows of [{ [id4]: { q: '0', other: { lotId: id5, q: '30' } }, [id5]: { q: '20' } }, { [id4]: { q: '31', agreed: true }, [id5]: { q: '20' } }]) {
    const r = buildConfirm(s, order(s, a), draftOf(rows, { accept: true }), 'laboratorio', TODAY);
    assert.equal(r.built, undefined);
    assert.deepEqual(r.problems.map(p => p.code), ['admin-only']);
  }
  assert.deepEqual(buildConfirm(s, order(s, a), draftOf({ [id4]: { q: '30' }, [id5]: { q: '20' } }, { closeRest: true }), 'laboratorio', TODAY).problems.map(p => p.code), ['admin-only']);
});

test('«Il cliente non vuole il resto»: le righe ridotte senza motivo prendono «il cliente ne vuole meno»', () => {
  const { s, a } = scene(); const id4 = lotId(s, '261204'); const id5 = lotId(s, '261205');
  const { built } = buildConfirm(s, order(s, a), draftOf({ [id4]: { q: '10' }, [id5]: { q: '20' } }, { closeRest: true }), 'amministrazione', TODAY);
  assert.deepEqual(built!.action.lines![0], { lotId: id4, quantity: 10, reason: 'cliente' });
  assert.equal(built!.action.closeRest, true);
  const after = run(s, built!.action);
  assert.equal(order(after, a).lines.find(l => l.lotId === id4)!.quantity, 10);
});

test('R6: il codice del foglio vecchio spegne il salvataggio (ristampa); quello giusto va nell’azione', () => {
  const sc = scene(); const a = sc.a; let { s, b } = sc; const sheetB = orderSheetCode(order(s, b));
  // Correzione giro 1 (osservatore): il codice serve sempre, anche senza cambi dopo la stampa.
  assert.deepEqual(sheetStatus(order(s, b), ''), { need: true, blocked: 'code' });
  // B perde merce dopo la stampa (rettifica del lotto oltre la merce libera, dall'ordine con la data più lontana).
  const sheetA = orderSheetCode(order(s, a));
  s = act(s, { type: 'lot.adjust', lotId: lotId(s, '261205'), delta: -20, reason: 'Conteggio (prova)', responsible: 'Ufficio PROVA' });
  const hit = [a, b].find(id => (order(s, id).log ?? []).length)!; if (hit === a) b = a;
  const st = sheetStatus(order(s, b), (hit === a ? sheetA : sheetB).toLowerCase());
  assert.equal(st.need, true); assert.equal(st.blocked, 'reprint'); assert.equal(checkSheetCode(order(s, b), hit === a ? sheetA : sheetB).status, 'reprint');
  assert.equal(sheetStatus(order(s, b), '').blocked, 'code', 'senza codice non si salva');
  assert.equal(sheetStatus(order(s, b), orderSheetCode(order(s, b))).blocked, undefined);
  const d = fillDraft({ ...emptyDraft(), sheet: orderSheetCode(order(s, a)).toLowerCase() }, order(s, a));
  assert.equal(buildConfirm(s, order(s, a), d, 'amministrazione', TODAY).built!.action.sheet, orderSheetCode(order(s, a)));
});

test('«Correggi la conferma»: la bozza nuova parte dalle righe della conferma annullata', () => {
  const { s, a } = scene(); const id4 = lotId(s, '261204'); const id5 = lotId(s, '261205');
  const s1 = run(s, { type: 'order.prepare', orderId: a, lines: [{ lotId: id4, quantity: 25, reason: 'mancano' }, { lotId: id5, quantity: 20 }], sheet: orderSheetCode(order(s, a)) });
  const seed = seedDraft(order(s1, a).prepared!, s1);
  assert.deepEqual(seed.rows, { [id4]: { q: '25', reason: 'mancano', note: '' }, [id5]: { q: '20', reason: '', note: '' } });
  assert.equal(seed.sheet, orderSheetCode(order(s, a)));
  const s2 = run(s1, { type: 'order.unprepare', orderId: a, reason: 'Correzione della conferma del carico' });
  const { built } = buildConfirm(s2, order(s2, a), seed, 'amministrazione', TODAY);
  run(s2, built!.action);
});

/** Generatore con seme fisso (mulberry32): le stesse 400 bozze a ogni giro. */
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('prova a caso, seme 20261214, 400 bozze: ogni azione costruita passa dal dominio e i cartoni tornano', () => {
  const rand = rng(20261214); const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const { s: s0, a } = scene();
  const s = act(s0, { type: 'lot.receive', lot: { productId: s0.products[0].id, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 15 } });
  const ids = [lotId(s, '261204'), lotId(s, '261205'), lotId(s, '261210')];
  let built = 0; let rejected = 0;
  for (let i = 0; i < 400; i++) {
    const role = rand() < 0.25 ? 'laboratorio' as const : 'amministrazione' as const;
    const rows: Record<string, RowDraft> = {};
    for (const [lot, open] of [[ids[0], 30], [ids[1], 20]] as const) {
      const row: RowDraft = { q: String(Math.max(0, open + Math.floor(rand() * 8) - 6)), reason: pick(['', 'mancano', 'mezzo', 'cliente', 'altro'] as const), note: pick(['', 'cartone rotto', 'pila davanti']), later: pick(['', 'si', 'no'] as const), agreed: rand() < 0.5 };
      if (rand() < 0.3) row.other = { lotId: pick(ids.filter(x => x !== lot)), q: String(1 + Math.floor(rand() * (open + 3))) };
      rows[lot] = row;
    }
    const draft: ConfirmDraft = { rows, sheet: rand() < 0.3 ? orderSheetCode(order(s, a)) : '', closeRest: rand() < 0.15, accept: rand() < 0.7 };
    const r = buildConfirm(s, order(s, a), draft, role, TODAY);
    if (!r.built) { assert.ok(r.problems.length > 0); rejected++; continue; }
    built++;
    assert.ok(canRecordAction(role, r.built.action), `bozza ${i}: il profilo ${role} può salvare quello che la pagina costruisce`);
    let after: State;
    try { after = check(applyAction(s, r.built.action, { now: NOW, id: () => `caso-${i}-${crypto.randomUUID()}` })); }
    catch (e) { assert.fail(`bozza ${i} rifiutata dal dominio: ${(e as Error).message}\n${JSON.stringify(draft)}`); }
    // I cartoni pronti sono quelli scritti nella bozza: presi del lotto scritto (fino al dovuto) + lotti diversi + in più.
    const want = Object.values(rows).reduce((t, row) => t + Number(row.q) + (row.other ? Number(row.other.q) : 0), 0);
    const got = order(after, a).prepared!.lines.reduce((t, l) => t + l.quantity, 0);
    assert.equal(got, want, `bozza ${i}: cartoni pronti`);
  }
  assert.ok(built >= 60 && rejected >= 60, `casi costruiti ${built}, rifiutati prima ${rejected}`);
});

test('collaudo A+B (F3): la bozza resta nel browser dopo una ricarica, solo per lo stesso ordine, 12 ore, e si cancella dopo il salvataggio', () => {
  const mem = new Map<string, string>();
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } };
  let s = base(); s = newOrder(s, '8101', [['261204', 30], ['261205', 20]]); const a = lastOrder(s);
  const sig = orderSheetCode(order(s, a)); const t0 = Date.parse(NOW);
  const draft = draftOf({ [lotId(s, '261204')]: { q: '25', reason: 'mancano' } }, { sheet: 'AB12', tried: true });
  storeDraft(storage, a, sig, draft, true, t0);
  const back = readStoredDraft(storage, a, sig, t0 + 60_000);
  const { tried: _tried, ...withoutTried } = draft; void _tried;
  assert.deepEqual(back, { draft: withoutTried, diff: true }, 'ripresa uguale, senza «tried»');
  assert.equal(readStoredDraft(storage, 'altro-ordine', sig, t0), undefined, 'altro ordine: niente');
  assert.equal(readStoredDraft(storage, a, 'ZZZZ', t0), undefined, 'ordine cambiato (codice del foglio diverso): niente, e la bozza vecchia si toglie');
  assert.equal(mem.size, 0);
  storeDraft(storage, a, sig, draft, false, t0);
  assert.equal(readStoredDraft(storage, a, sig, t0 + DRAFT_STORE_MAX_MS + 1), undefined, 'più di 12 ore: niente');
  storeDraft(storage, a, sig, draft, false, t0);
  storeDraft(storage, a, sig, emptyDraft(), false, t0);
  assert.equal(mem.size, 0, 'bozza vuota = niente in memoria');
  storeDraft(storage, a, sig, draft, false, t0); clearStoredDraft(storage, a);
  assert.equal(readStoredDraft(storage, a, sig, t0), undefined, 'dopo il salvataggio riuscito: cancellata');
  mem.set(DRAFT_STORE_PREFIX + a, '{"sig":"' + sig + '","at":' + t0 + ',"draft":{"rows":[1],"sheet":3}}');
  assert.equal(readStoredDraft(storage, a, sig, t0), undefined, 'dati rovinati: ignorati e tolti');
  assert.equal(mem.size, 0);
  assert.equal(readStoredDraft(undefined, a, sig, t0), undefined, 'senza browser: niente');
  // La bozza ripresa costruisce la stessa azione di prima.
  storeDraft(storage, a, sig, draft, true, t0);
  const again = readStoredDraft(storage, a, sig, t0)!.draft;
  assert.deepEqual(buildConfirm(s, order(s, a), again, 'amministrazione', TODAY).built?.action, buildConfirm(s, order(s, a), draft, 'amministrazione', TODAY).built?.action);
});

test('collaudo A+B (F3): due righe con lo stesso «lotto preso davvero»; la seconda vede i cartoni rimasti e il problema subito', () => {
  let s = base(); s = act(s, { type: 'lot.receive', lot: { productId: s.products.find(p => p.code === '00123')!.id, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 25 } });
  s = newOrder(s, '8101', [['261204', 30], ['261205', 20]]); const a = lastOrder(s);
  const id4 = lotId(s, '261204'); const id5 = lotId(s, '261205'); const id10 = lotId(s, '261210');
  const draft = draftOf({ [id4]: { q: '10', other: { lotId: id10, q: '20' } }, [id5]: { q: '0', other: { lotId: id10, q: '20' } } });
  assert.deepEqual([...otherRowsTaken(draft, id5)], [[id10, 20]], 'R2: la R1 ne prende già 20');
  assert.deepEqual([...otherRowsTaken(draft, id4)], [[id10, 20]]);
  assert.equal(lotChoices(s, id5, TODAY).find(c => c.lot.id === id10)!.free, 25, 'senza le altre righe: 25');
  assert.equal(lotChoices(s, id5, TODAY, otherRowsTaken(draft, id5)).find(c => c.lot.id === id10)!.free, 5, 'con la R1: 5 liberi');
  const { built, problems } = buildConfirm(s, order(s, a), draft, 'amministrazione', TODAY, id => id === id4 ? 'R1' : 'R2');
  assert.equal(built, undefined);
  assert.deepEqual(problems, [{ text: 'R2: nel gestionale il lotto 261210 ha solo 25 CRT non bloccati e 20 sono già in questo carico: controlla il lotto preso.', lotId: id5, code: 'not-enough' }]);
  // 20 + 5: basta.
  const ok = buildConfirm(s, order(s, a), draftOf({ [id4]: { q: '10', other: { lotId: id10, q: '20' } }, [id5]: { q: '15', other: { lotId: id10, q: '5' } } }), 'amministrazione', TODAY);
  assert.deepEqual(ok.problems, []);
});
