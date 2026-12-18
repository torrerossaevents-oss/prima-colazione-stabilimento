/**
 * Flusso completo, pezzo F5b (progetto v4, 14/12/2026): finestre «Lotto partito diverso» e «Correggi le pedane».
 * - Lotto partito diverso su un'uscita con pedane: prima del salvataggio la finestra mostra la versione nuova proposta
 *   (swapInPallets, la stessa del dominio). «Come proposto» = un solo POST order.fixShippedLot senza load (il dominio
 *   salva la stessa proposta, auto:true); «Pedane diverse dal foglio» = un solo POST con load, somme controllate dal vivo
 *   con la frase del dominio. Somme sbagliate = pulsante spento e nessuna azione.
 * - Dopo il salvataggio il messaggio ricorda «Ricordati di correggere il documento in TeamSystem».
 * - Correggi le pedane (order.palletsFix, solo amministrazione): uscite con pedane, ultima versione da correggere,
 *   somme sull'uscita (dopo la partenza) o sul pronto; limite della v21 detto prima.
 * - Porta: quello che la pagina lascia salvare, il dominio lo accetta; quello che la pagina ferma per le pedane, il
 *   dominio lo rifiuta con la stessa frase (prova a caso con seme fisso 20261216, 360 casi).
 * Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOADS_TOO_MANY_TEXT, type Action, type DomainError, type LoadPallet, type State } from '../lib/domain.ts';
import { checkPallets, exitLoad, fixAction, fixLotPallets, palletsFixExits, type Fields } from '../lib/dispatch-input.ts';
import { palletsDraftOf, type LoadPalletDraft } from '../lib/load-confirm.ts';
import { swapInPallets } from '../lib/pallet-swap.ts';
import { act, base, check, lastOrder, lotId, newOrder, order, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const M1 = 'Furgone PROVA 1';
const fields = (o: Record<string, unknown>): Fields => ({ get: (k: string) => o[k] === undefined ? null : String(o[k]) });
const pal = (s: State, k: LoadPallet['k'], ...rows: [string, number][]): LoadPallet => ({ k, r: rows.map(([code, q]) => [lotId(s, code), q]) });
const codes = (s: State, pallets: LoadPallet[]) => pallets.map(p => [p.k, ...p.r.map(([id, q]) => `${s.lots.find(l => l.id === id)!.code}×${q}`)]);
/** Prova sulla carta della v3: 261204 × 40, 261206 × 20; P1 mista 40 + 14, P2 resto 261206 × 6. */
const palletsB = (s: State) => [pal(s, 'mista', ['261204', 40], ['261206', 14]), pal(s, 'strati', ['261206', 6])];

/** Pronto con le pedane confermate (amministrazione), facoltativamente partito con il DDT 812. */
function ready(lines: [string, number][], pallets: (s: State) => LoadPallet[], go = true): { s: State; a: string } {
  let s = base();
  s = newOrder(s, '8101', lines); const a = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: a, load: { pallets: pallets(s), vehicleId: vehicleId(s, M1) } } as Action);
  if (!go) return { s, a };
  s = send(s, [a]); s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, a).ts!.ref, number: '812', date: TODAY }], source: 'mano' });
  // F6: al numero del documento la merce parte da sola (scarico automatico), con le pedane e il mezzo confermati.
  return { s, a };
}
const lastLoad = (s: State, a: string) => order(s, a).documents.find(d => d.n === 1)!.prepared!.loads!.at(-1)!;
const fixFields = (s: State, from: string, to: string, quantity: number, extra: Record<string, unknown> = {}) =>
  fields({ exit: 1, fromLotId: lotId(s, from), toLotId: lotId(s, to), quantity, reason: 'Lotto letto male sul foglio (prova)', responsible: 'Ufficio PROVA', ...extra });

test('uscite con pedane: partita con le pedane sì, pronto in corso sì, uscita di prima senza pedane no', () => {
  const { s, a } = ready([['261204', 40], ['261206', 20]], palletsB);
  const exits = palletsFixExits(order(s, a));
  assert.deepEqual(exits.map(x => [x.n, x.departed, x.last.v, x.reference]), [[1, true, 1, 'DDT 812 del 11/12/2026']]);
  assert.deepEqual([...exits[0].want].map(([id, q]) => [s.lots.find(l => l.id === id)!.code, q]), [['261204', 40], ['261206', 20]]);
  const live = ready([['261204', 10]], x => [pal(x, 'strati', ['261204', 10])], false);
  assert.deepEqual(palletsFixExits(order(live.s, live.a)).map(x => [x.n, x.departed]), [[1, false]]);
  // Pronto di prima (senza pedane confermate): niente da correggere.
  let old = base(); old = newOrder(old, '8101', [['261204', 10]]); const b = lastOrder(old);
  old = act(old, { type: 'order.prepare', orderId: b, pallets: 1 } as Action);
  assert.deepEqual(palletsFixExits(order(old, b)), []);
  assert.equal(exitLoad(order(old, b), 1), undefined);
});

test('lotto partito diverso: la proposta si vede prima e il dominio salva la stessa (auto, un solo POST senza load)', () => {
  const { s, a } = ready([['261204', 40], ['261206', 20]], palletsB);
  const p = fixLotPallets(order(s, a), 1, lotId(s, '261204'), lotId(s, '261205'), 10)!;
  assert.deepEqual(codes(s, p.proposal), [['mista', '261204×30', '261205×10', '261206×14'], ['strati', '261206×6']]);
  assert.equal(p.proposalOk, true);
  assert.deepEqual(p.changed, [0], 'cambia solo P1');
  assert.deepEqual([...p.want].map(([id, q]) => [s.lots.find(l => l.id === id)!.code, q]), [['261204', 30], ['261206', 20], ['261205', 10]]);
  const built = fixAction('fixlot', fixFields(s, '261204', '261205', 10), a, s);
  assert.ok('action' in built);
  assert.equal('load' in built.action, false, 'come proposto: niente load, il dominio applica la stessa proposta');
  assert.equal(built.message, 'Lotto partito corretto. Ricordati di correggere il documento in TeamSystem: DDT 812 del 11/12/2026.');
  const saved = check(act(s, built.action));
  assert.deepEqual(lastLoad(saved, a).pallets, p.proposal);
  assert.equal(lastLoad(saved, a).auto, true);
});

test('lotto partito diverso con le pedane scritte a mano: load mandato, somme giuste salvate, sbagliate ferme con la frase del dominio', () => {
  const { s, a } = ready([['261204', 40], ['261206', 20]], palletsB);
  const p = fixLotPallets(order(s, a), 1, lotId(s, '261204'), lotId(s, '261205'), 10)!;
  // Il foglio dice: il lotto nuovo è sulla P2.
  const manual: LoadPalletDraft[] = [{ k: 'mista', r: [{ lotId: lotId(s, '261204'), q: '30' }, { lotId: lotId(s, '261206'), q: '14' }] }, { k: 'mista', r: [{ lotId: lotId(s, '261206'), q: '6' }, { lotId: lotId(s, '261205'), q: '10' }] }];
  const ok = checkPallets(s, manual, p.want, true);
  assert.deepEqual(ok.problems, []);
  const built = fixAction('fixlot', fixFields(s, '261204', '261205', 10, { load: JSON.stringify({ pallets: ok.pallets }) }), a, s);
  assert.ok('action' in built);
  const saved = check(act(s, built.action));
  assert.deepEqual(codes(saved, lastLoad(saved, a).pallets), [['mista', '261204×30', '261206×14'], ['mista', '261206×6', '261205×10']]);
  assert.equal(lastLoad(saved, a).auto, undefined);
  // Caso 3 della v3: L102 (qui 261205) a 9 invece di 10.
  manual[1].r[1].q = '9';
  const wrong = checkPallets(s, manual, p.want, true);
  const text = 'Le pedane non tornano con i lotti partiti: 261205 9 invece di 10.';
  assert.deepEqual(wrong.problems, [text]);
  assert.deepEqual(wrong.sums.filter(x => x.got !== x.want).map(x => [x.code, x.got, x.want]), [['261205', 9, 10]]);
  // Il pulsante è spento; anche se il modulo partisse, fixAction non costruisce l'azione.
  assert.deepEqual(fixAction('fixlot', fixFields(s, '261204', '261205', 10, { loadError: text }), a, s), { error: text });
  // La stessa azione mandata a mano al dominio: stessa frase.
  const forced = { ...(built.action as Extract<Action, { type: 'order.fixShippedLot' }>), load: { pallets: wrong.pallets } };
  assert.throws(() => act(s, forced), (e: DomainError) => e.message === text);
});

test('lotto partito diverso su un’uscita senza pedane: la finestra resta come prima', () => {
  let s = base(); s = newOrder(s, '8101', [['261204', 10]]); const a = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: a, pallets: 1 } as Action);
  s = send(s, [a]); s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, a).ts!.ref, number: '813', date: TODAY }], source: 'mano' });
  s = act(s, { type: 'order.dispatch', orderId: a, load: { pallets: 1, epalOut: 1, vehicleId: vehicleId(s, M1) } } as Action);
  assert.equal(fixLotPallets(order(s, a), 1, lotId(s, '261204'), lotId(s, '261205'), 4), undefined);
  const built = fixAction('fixlot', fixFields(s, '261204', '261205', 4), a, s);
  assert.ok('action' in built); assert.equal('load' in built.action, false);
  assert.equal(built.message, 'Lotto partito corretto. Ricordati di correggere il documento in TeamSystem: DDT 813 del 11/12/2026.');
  check(act(s, built.action));
});

test('lotto partito diverso: pedane rotte prima (somme già diverse) = proposta segnata da ricontrollare', () => {
  const { s, a } = ready([['261204', 40], ['261206', 20]], palletsB);
  // Più di quanto c'è sulle pedane del lotto vecchio: la proposta non torna (il dominio la salva lo stesso, «ricontrolla»).
  const p = fixLotPallets(order(s, a), 1, lotId(s, '261204'), lotId(s, '261205'), 40)!;
  assert.equal(p.proposalOk, true);
  const odd = structuredClone(order(s, a)); odd.documents.find(d => d.n === 1)!.prepared!.loads![0].pallets[1].r[0][1] = 5;
  const q = fixLotPallets(odd, 1, lotId(s, '261204'), lotId(s, '261205'), 10)!;
  assert.equal(q.proposalOk, false);
});

test('correggi le pedane: dopo la partenza somme sull’uscita, prima sul pronto; il messaggio ricorda TeamSystem se cambia il numero', () => {
  const { s, a } = ready([['261204', 40], ['261206', 20]], palletsB);
  const x = exitLoad(order(s, a), 1)!;
  const draft = palletsDraftOf(x.last.pallets);
  draft.push({ k: 'strati', r: [{ lotId: lotId(s, '261206'), q: '2' }] }); draft[1].r[0].q = '4';
  const res = checkPallets(s, draft, x.want, true);
  assert.deepEqual(res.problems, []);
  const built = fixAction('palletsfix', fields({ exit: 1, reason: 'Pedane ricontate al rientro (prova)', load: JSON.stringify({ pallets: res.pallets }) }), a, s);
  assert.ok('action' in built);
  assert.deepEqual(built.action, { type: 'order.palletsFix', orderId: a, n: 1, load: { pallets: res.pallets }, reason: 'Pedane ricontate al rientro (prova)' });
  // Osservatore, giro 2: a video anche la frase delle EPAL e della «Rettifica EPAL», la stessa dello storico.
  const epalText = ` EPAL registrate alla partenza: ${order(s, a).documents[0].load?.epalOut ?? 0}. Non cambiano da sole: se sono cambiate anche loro, usa «Rettifica EPAL» (Ordini > Altro).`;
  assert.equal(built.message, `Pedane dell’uscita 1 corrette: da 2 a 3. Ricordati di correggere il documento in TeamSystem: DDT 812 del 11/12/2026.${epalText}`);
  const saved = check(act(s, built.action));
  assert.ok(saved.audit.at(-1)!.detail.includes(epalText), 'la frase a video è quella dello storico');
  assert.equal(lastLoad(saved, a).v, 2);
  assert.ok((saved.tsFixes ?? []).some(f => f.kind === 'partito-diverso' && f.orderId === a));
  // Stesso numero di pedane: nessun promemoria.
  const same = palletsDraftOf(x.last.pallets); same[0].k = 'intera';
  const r2 = checkPallets(s, same, x.want, true);
  const b2 = fixAction('palletsfix', fields({ exit: 1, reason: 'Tipo corretto (prova)', load: JSON.stringify({ pallets: r2.pallets }) }), a, s);
  assert.ok('action' in b2); assert.equal(b2.message, 'Pedane dell’uscita 1 corrette.');
  // Prima della partenza: le somme sono quelle del carico confermato (frase del dominio).
  const live = ready([['261204', 10]], y => [pal(y, 'strati', ['261204', 10])], false);
  const lx = exitLoad(order(live.s, live.a), 1)!;
  const bad = checkPallets(live.s, [{ k: 'strati', r: [{ lotId: lotId(live.s, '261204'), q: '8' }] }], lx.want, false);
  const text = 'Le pedane non tornano con il carico confermato: 261204 8 invece di 10.';
  assert.deepEqual(bad.problems, [text]);
  assert.throws(() => act(live.s, { type: 'order.palletsFix', orderId: live.a, n: 1, load: { pallets: bad.pallets }, reason: 'prova' } as Action), (e: DomainError) => e.message === text);
  assert.deepEqual(fixAction('palletsfix', fields({ exit: 1, reason: 'prova', loadError: text }), live.a, live.s), { error: text });
});

test('correggi le pedane: la v21 si rifiuta e si dice prima (le versioni del lotto corretto non contano)', () => {
  const made = ready([['261204', 10]], x => [pal(x, 'strati', ['261204', 10])]); const a = made.a; let s = made.s;
  for (let i = 0; i < 18; i++) s = act(s, { type: 'order.palletsFix', orderId: a, n: 1, load: { pallets: [{ k: i % 2 ? 'strati' : 'mista', r: [[lotId(s, '261204'), 10]] }] }, reason: `Giro ${i} (prova)` } as Action);
  assert.equal(exitLoad(order(s, a), 1)!.tooMany, false, 'la v20 è la prossima: si può ancora');
  assert.equal(exitLoad(order(s, a), 1)!.nextV, 20);
  s = act(s, { type: 'order.palletsFix', orderId: a, n: 1, load: { pallets: [{ k: 'intera', r: [[lotId(s, '261204'), 10]] }] }, reason: 'Ultima (prova)' } as Action);
  const x = exitLoad(order(s, a), 1)!;
  assert.equal(x.tooMany, true); assert.equal(x.nextV, 21);
  assert.throws(() => act(s, { type: 'order.palletsFix', orderId: a, n: 1, load: { pallets: [{ k: 'strati', r: [[lotId(s, '261204'), 10]] }] }, reason: 'Ancora (prova)' } as Action), (e: DomainError) => e.message === LOADS_TOO_MANY_TEXT);
  // Una correzione del lotto aggiunge una versione che non conta: il limite resta uguale.
  s = act(s, { type: 'order.fixShippedLot', orderId: a, n: 1, fromLotId: lotId(s, '261204'), toLotId: lotId(s, '261205'), quantity: 2, reason: 'Lotto letto male (prova)', responsible: 'Ufficio PROVA' } as Action);
  assert.equal(exitLoad(order(s, a), 1)!.tooMany, true);
});

test('pedane scritte male: pedana vuota, lotto da scegliere, cartoni sbagliati, lotto ripetuto', () => {
  const { s, a } = ready([['261204', 10]], x => [pal(x, 'strati', ['261204', 10])]);
  const want = exitLoad(order(s, a), 1)!.want; const id4 = lotId(s, '261204');
  const problems = (draft: LoadPalletDraft[]) => checkPallets(s, draft, want, true).problems;
  assert.deepEqual(problems([]), ['Scrivi almeno una pedana.']);
  assert.deepEqual(problems([{ k: 'strati', r: [{ lotId: id4, q: '10' }] }, { k: 'strati', r: [] }]), ['P2 è vuota: scrivi un lotto oppure togli la pedana.']);
  assert.deepEqual(problems([{ k: 'strati', r: [{ lotId: '', q: '10' }] }]), ['P1: scegli il lotto.']);
  assert.deepEqual(problems([{ k: 'strati', r: [{ lotId: id4, q: '0' }] }]), ['P1: scrivi i cartoni del lotto 261204.']);
  assert.deepEqual(problems([{ k: 'strati', r: [{ lotId: id4, q: '4,5' }] }]), ['P1: scrivi i cartoni del lotto 261204.']);
  assert.deepEqual(problems([{ k: 'mista', r: [{ lotId: id4, q: '5' }, { lotId: id4, q: '5' }] }]), ['P1: lotto 261204 scritto due volte, scrivilo una volta sola.']);
  assert.deepEqual(fixAction('palletsfix', fields({ exit: 1, reason: 'prova', load: '{rotto' }), a, s), { error: 'Pedane non leggibili: ricarica la pagina e riscrivile.' });
});

/** Generatore con seme fisso (mulberry32). */
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('porta, prova a caso (seme 20261216, 360 casi): la pagina lascia salvare se e solo se il dominio accetta, con la stessa frase', () => {
  const r = rng(20261216); const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  let accepted = 0, refused = 0;
  for (let i = 0; i < 360; i++) {
    const q4 = int(1, 60); const q6 = int(0, 30);
    const lines: [string, number][] = [['261204', q4], ...(q6 ? [['261206', q6] as [string, number]] : [])];
    // Pedane del pronto: tutto il 261204 diviso in due pedane a caso, il 261206 sull'ultima.
    const split = int(0, q4);
    const { s, a } = ready(lines, x => {
      const ps: LoadPallet[] = [];
      if (split) ps.push(pal(x, 'mista', ['261204', split]));
      const rest: [string, number][] = [...(q4 - split ? [['261204', q4 - split] as [string, number]] : []), ...(q6 ? [['261206', q6] as [string, number]] : [])];
      if (rest.length) ps.push(pal(x, rest.length > 1 ? 'mista' : 'strati', ...rest));
      return ps;
    });
    const kind = pick(['fixlot', 'palletsfix'] as const);
    const quantity = int(1, q4); const to = '261205';
    const x = exitLoad(order(s, a), 1)!;
    let want = x.want; let proposal = x.last.pallets;
    if (kind === 'fixlot') {
      const p = fixLotPallets(order(s, a), 1, lotId(s, '261204'), lotId(s, to), quantity)!;
      assert.deepEqual(p.proposal, swapInPallets(x.last.pallets, lotId(s, '261204'), lotId(s, to), quantity));
      want = p.want; proposal = p.proposal;
    }
    // Bozza: la proposta, poi da 0 a 2 ritocchi a caso su cartoni, tipo, righe o pedane.
    const draft = palletsDraftOf(proposal);
    for (let k = int(0, 2); k > 0; k--) {
      const m = pick(['q', 'k', 'add', 'drop', 'lot']);
      const pi = int(0, draft.length - 1); const row = draft[pi]?.r[int(0, Math.max(0, (draft[pi]?.r.length ?? 1) - 1))];
      if (m === 'q' && row) row.q = String(Math.max(0, Number(row.q) + int(-2, 2)));
      if (m === 'k' && draft[pi]) draft[pi].k = pick(['intera', 'strati', 'mista'] as const);
      if (m === 'add') draft.push({ k: 'strati', r: [{ lotId: lotId(s, pick(['261204', '261205', '261206'])), q: String(int(1, 3)) }] });
      if (m === 'drop' && draft.length > 1) draft.splice(pi, 1);
      if (m === 'lot' && row) row.lotId = lotId(s, pick(['261204', '261205', '261206']));
    }
    const res = checkPallets(s, draft, want, true);
    const extra = { load: JSON.stringify({ pallets: res.pallets }), ...(res.problems.length ? { loadError: res.problems[0] } : {}) };
    const built = kind === 'fixlot'
      ? fixAction('fixlot', fixFields(s, '261204', to, quantity, extra), a, s)
      : fixAction('palletsfix', fields({ exit: 1, reason: 'Prova a caso (prova)', ...extra }), a, s);
    // La stessa azione con le pedane così come sono scritte, mandata comunque al dominio.
    const raw: LoadPallet[] = draft.map(p => ({ k: p.k, r: p.r.map(x => [x.lotId, Number(x.q)] as [string, number]) }));
    const base = kind === 'fixlot'
      ? { type: 'order.fixShippedLot' as const, orderId: a, n: 1, fromLotId: lotId(s, '261204'), toLotId: lotId(s, to), quantity, reason: 'Lotto letto male sul foglio (prova)', responsible: 'Ufficio PROVA', load: { pallets: raw } }
      : { type: 'order.palletsFix' as const, orderId: a, n: 1, reason: 'Prova a caso (prova)', load: { pallets: raw } };
    let domainError = '';
    try { check(act(s, base as Action)); } catch (e) { domainError = (e as DomainError).message; }
    if (res.problems.length) {
      refused++;
      assert.deepEqual(built, { error: res.problems[0] }, `caso ${i}: la pagina non costruisce l’azione`);
      assert.ok(domainError, `caso ${i}: il dominio deve rifiutare`);
      if (res.problems[0].startsWith('Le pedane non tornano')) assert.equal(domainError, res.problems[0], `caso ${i}: stessa frase`);
    } else {
      accepted++;
      assert.ok('action' in built, `caso ${i}`);
      assert.equal(domainError, '', `caso ${i}: il dominio deve accettare`);
      check(act(s, built.action));
    }
  }
  assert.ok(accepted > 60 && refused > 60, `casi accettati ${accepted}, rifiutati ${refused}`);
});
