/**
 * Pedane P1 (15/12/2026): base dietro l'interruttore, vocabolario, formato delle letture, contratto fra i pezzi.
 * Criteri del progetto (architetto.md v3.1): C1 (interruttore spento = gestionale come prima), C7 (peso, anche
 * scripts/bench-pallets.ts), formato delle letture con andata e ritorno su 200 letture a caso (seme fisso 20261215).
 * Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, auditGroupOf, initialState, validateState, type Action, type State } from '../lib/domain.ts';
import { normalizeRead, palletBalance, palletsToArchive, parseReadDetail, readDetail, PALLET_ACTION_TYPES, PALLET_ADMIN_ACTIONS, PALLET_LAB_ACTIONS, type CellPallet, type PalletRead } from '../lib/pallets.ts';
import { PAROLE_VIETATE, PEDANE, TIMELINE_WORDS, TRUCK_TEXT, parolaVietata, tutteLeScritte } from '../lib/pedane-parole.ts';
import { TRUCK_TEXT as TRUCK_FROM_PLAN } from '../lib/truck-plan.ts';
import { TIMELINE_WORDS as WORDS_FROM_TIMELINE } from '../lib/lot-timeline.ts';
import { canRecord, canRecordAction } from '../lib/permissions.ts';
import { partition, rehydrate } from '../lib/archive.ts';
import { nextStep } from '../lib/pallets-read.ts';
import { planMove } from '../lib/pallets-move.ts';
import { checkLoad, guide, planLoad } from '../lib/pallets-load.ts';
import { birthSync } from '../lib/pallets-birth.ts';
import { sheetQueue } from '../lib/pallets-sheets.ts';
import { palletIssues } from '../lib/pallets-issues.ts';
import { liveModel } from '../lib/pallets-live.ts';
import { benchPallets, PALLET_LIMIT } from '../scripts/bench-pallets.ts';

const SEME = 20261215;
let benchCache: ReturnType<typeof benchPallets> | undefined;
/** Il bench (600 azioni vere) gira una volta sola per le due prove C7. */
const bench = () => benchCache ??= benchPallets(SEME);
function rng(seed: number) { let x = seed >>> 0; return () => { x = (x + 0x6D2B79F5) >>> 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const NOW = '2026-12-15T09:00:00.000Z';
let n = 0;
const ctx = (actor = 'admin-prova') => ({ now: NOW, id: () => `id-${++n}`, actor });

// ---------- Formato delle letture: andata e ritorno ----------

/** Lettura a caso, anche con testo «cattivo» (come scrive una pistola che fa da tastiera). */
function randomRead(r: () => number): unknown {
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const nasty = ['', ' ', '·', ' · ', '=', 'a=b', '\n', 'LA03', 'L-A03', 'la03', 'Cliente A PROVA', 'Vai al posto LA05, pedana …0031', 'àèìòù', 'x'.repeat(300)];
  const codes = ['P2612150001', 'P2612159999', 'LA03', 'L/A03', 'ORD-PROVA-7', 'PEDANA NUOVA', 'P26121500', ...nasty];
  const day = 1 + Math.floor(r() * 28);
  const at = `2026-12-${String(day).padStart(2, '0')}T${String(Math.floor(r() * 24)).padStart(2, '0')}:${String(Math.floor(r() * 60)).padStart(2, '0')}:${String(Math.floor(r() * 60)).padStart(2, '0')}.${String(Math.floor(r() * 1000)).padStart(3, '0')}Z`;
  const out: Record<string, unknown> = { at, code: pick(codes), esito: pick(['ok', 'att', 'fermo'] as const) };
  if (r() < 0.6) out.l = pick(['LA03', 'LB12', ...nasty]);
  if (r() < 0.6) out.lot = pick(['261215', '261201', ...nasty]);
  if (r() < 0.6) out.n = Math.floor(r() * 73);
  if (r() < 0.5) out.o = pick(['ord-1', 'Cliente B PROVA', ...nasty]);
  if (r() < 0.4) out.why = pick([PEDANE.lotBlocked, PEDANE.otherLot, ...nasty]);
  if (r() < 0.4) out.dopo = pick([PEDANE.goTo('LA03', 'P2612150031'), ...nasty]);
  return out;
}

test('letture: readDetail e parseReadDetail, andata e ritorno su 200 letture a caso (seme 20261215)', () => {
  const r = rng(SEME);
  let checked = 0;
  for (let i = 0; i < 200; i++) {
    const raw = randomRead(r);
    const read = normalizeRead(raw);
    if (typeof read === 'string') continue; // rifiutata: mai una lettura indovinata
    const detail = readDetail(read);
    assert.deepEqual(parseReadDetail(detail), read, `lettura ${i}: ${detail}`);
    assert.ok(!detail.includes('\n'), 'una riga sola');
    assert.ok(detail.length < 1000, 'dentro AUDIT_DETAIL_MAX');
    checked++;
  }
  assert.ok(checked >= 150, `almeno 150 letture valide su 200 (${checked})`);
});

test('letture: formato fisso con « · », ordine dei campi fisso, testi non validi rifiutati', () => {
  const read: PalletRead = { at: '2026-12-15T07:30:00.000Z', code: 'P2612150031', l: 'LA03', lot: '261215', n: 54, o: 'ord-1', esito: 'fermo', why: PEDANE.lotBlocked, dopo: 'LA05' };
  assert.equal(readDetail(read), 'P2612150031 · esito=fermo · posto=LA03 · lotto=261215 · cartoni=54 · ordine=ord-1 · motivo=Lotto bloccato · dopo=LA05 · ora=2026-12-15T07:30:00.000Z');
  assert.equal(readDetail({ at: read.at, code: 'LA03', esito: 'ok' }), 'LA03 · esito=ok · ora=2026-12-15T07:30:00.000Z');
  for (const bad of ['', 'esito=ok', 'P1 · esito=forse · ora=2026-12-15T07:30:00.000Z', 'P1 · esito=ok', 'P1 · esito=ok · ora=x · ora=y', 'P1 · esito=ok · cartoni=-3 · ora=2026-12-15T07:30:00.000Z', 'P1 · colore=rosso · esito=ok · ora=2026-12-15T07:30:00.000Z'])
    assert.throws(() => parseReadDetail(bad), /non valida/, bad);
  for (const bad of [null, 'P1', { at: 'ieri', code: 'P1', esito: 'ok' }, { at: NOW, code: '', esito: 'ok' }, { at: NOW, code: 'P1', esito: 'boh' }, { at: NOW, code: 'P1', esito: 'ok', n: 1.5 }, { at: NOW, code: '<script>', esito: 'ok' }])
    assert.equal(typeof normalizeRead(bad), 'string', JSON.stringify(bad));
});

// ---------- Vocabolario ----------

test('vocabolario: nessuna parola vietata nelle scritte; il controllo le trova davvero', () => {
  const all = tutteLeScritte();
  assert.ok(all.length > 80, `scritte controllate: ${all.length}`);
  for (const t of all) assert.equal(parolaVietata(t), undefined, t);
  for (const w of PAROLE_VIETATE) assert.ok(parolaVietata(`Adesso ${w.toLowerCase()} qui`), w);
  assert.equal(parolaVietata('FERMA la pedana'), 'FERMA');
  assert.equal(parolaVietata('FERMO'), undefined, 'FERMO è la sola parola per fermarsi');
  assert.equal(parolaVietata('Prelievo pedane'), 'Prelievo');
  assert.equal(parolaVietata('unitario'), undefined, 'parole intere');
  // In cella «posto» è solo il cartello L; sul camion «camion n. 4», mai «posto».
  assert.equal(TRUCK_TEXT.number(4), 'camion n. 4');
  for (const t of all.filter(x => /camion/i.test(x))) assert.ok(!/\bposto\b/i.test(t), t);
});

test('vocabolario: parolaVietata senza lookbehind dà lo stesso risultato della regola di prima su 300 testi a caso (seme 20261217)', () => {
  // Il lookbehind «(?<!…)» nella pagina ferma l'avvio su Safari dell'iPad prima della 16.4 (tests/item-search-correzioni.test.ts).
  // Oracolo: la regola di prima, usata solo qui in Node.
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const before = new RegExp(`(?<![\\p{L}\\p{N}])(${PAROLE_VIETATE.map(esc).join('|')})(?![\\p{L}\\p{N}])`, 'iu');
  let seed = 20261217;
  const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 2 ** 32; };
  const bits = [...PAROLE_VIETATE, 'FERMO', 'unitario', 'à', 'è', 'x', '1', ' ', '·', '-', 'pedana', 'Strati', 'PRENDI', 'ferma', '_', '.'];
  for (let i = 0; i < 300; i += 1) {
    const text = Array.from({ length: 1 + Math.floor(rnd() * 6) }, () => bits[Math.floor(rnd() * bits.length)]).join(rnd() < 0.5 ? '' : ' ');
    assert.equal(parolaVietata(text), before.exec(text)?.[1], JSON.stringify(text));
  }
});

test('vocabolario: i componenti delle pedane non scrivono testo fuori da pedane-parole.ts (C15a)', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const files = readdirSync('components').filter(f => f.startsWith('pedane-') && f.endsWith('.tsx'));
  assert.deepEqual(files.sort(), ['pedane-cella.tsx', 'pedane-coda.tsx', 'pedane-foglio.tsx', 'pedane-magazzino.tsx', 'pedane-scheda.tsx', 'pedane-sistemare.tsx']);
  for (const f of files) {
    const code = readFileSync(`components/${f}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    // Testo fra i tag JSX (>Parola<) o fra virgolette dentro il JSX con lettere accentate o spazi: vietato.
    assert.equal(/(?<!=)>\s*[A-Za-zÀ-ÿ][^<>{}]*</.test(code), false, `${f}: testo scritto nel componente`);
  }
});

test('vocabolario: TRUCK_TEXT e TIMELINE_WORDS spostati senza cambiare niente', () => {
  assert.equal(TRUCK_FROM_PLAN, TRUCK_TEXT);
  assert.equal(WORDS_FROM_TIMELINE, TIMELINE_WORDS);
  assert.equal(TRUCK_TEXT.spot(3, 2, 'Cliente A PROVA'), 'camion n. 3: fermata 2, Cliente A PROVA');
  assert.equal(TRUCK_TEXT.out(2, [1]), '2 pedane non entrano: fermata 1');
  assert.equal(TIMELINE_WORDS.missing, 'mancano: da verificare');
  assert.equal(PEDANE.readAgainNew('P2612150091'), 'Leggi di nuovo PEDANA NUOVA …0091');
  assert.equal(PEDANE.orderDoneNext, 'Ordine completo · Dopo: leggi il prossimo Foglio di carico, oppure Riepilogo');
});

// ---------- Interruttore (C1) ----------

test('C1 e caso 28: interruttore mai acceso: tutto come oggi, nessuna chiave pallets, le azioni delle pedane sono rifiutate', () => {
  const s = initialState();
  assert.equal(s.pallets, undefined); assert.equal(s.palletCfg, undefined);
  const added = applyAction(s, { type: 'product.add', product: { code: 'PROVA1', name: 'Cornetto PROVA', kind: 'finished', unit: 'pz', unitsPerBox: 10, minStock: 0 } }, ctx());
  assert.equal('pallets' in added, false, 'un\u2019azione di oggi non aggiunge chiavi delle pedane'); assert.equal('palletCfg' in added, false);
  const read: PalletRead = { at: NOW, code: 'P2612150001', esito: 'ok' };
  assert.throws(() => applyAction(s, { type: 'pallet.read', read }, ctx()), /Pedane spente/);
  for (const type of PALLET_ACTION_TYPES.filter(t => t !== 'pallet.config' && t !== 'pallet.read'))
    assert.throws(() => applyAction(s, { type } as Action, ctx()), /Pedane spente/, type);
});

test('C1: acceso, una lettura va nello storico come pallet.read e cambia solo u della pedana', () => {
  const on = applyAction(initialState(), { type: 'pallet.config', on: true }, ctx());
  assert.deepEqual(on.palletCfg, { on: true, seq: 0, blank: 0 });
  const pallet: CellPallet = { c: 'P2612150031', s: 'c', r: [['lot-1', 54]], l: 'LA03' };
  const before: State = { ...on, pallets: [pallet] };
  const read: PalletRead = { at: '2026-12-15T08:59:00.000Z', code: 'P2612150031', l: 'LA03', n: 54, esito: 'ok' };
  const after = applyAction(before, { type: 'pallet.read', read }, ctx('lab-prova'));
  const row = after.audit.at(-1)!;
  assert.equal(row.action, 'pallet.read');
  assert.deepEqual(parseReadDetail(row.detail), read);
  assert.equal(auditGroupOf(row.action), 'inventory', 'il filtro Magazzino dello storico trova pallet.*');
  assert.deepEqual({ ...after, audit: [], pallets: undefined }, { ...before, audit: [], pallets: undefined });
  assert.deepEqual(after.pallets, [{ ...pallet, u: read.at }]);
  // Una lettura più vecchia (arrivata dopo, rete persa) non sposta indietro u.
  const late = applyAction(after, { type: 'pallet.read', read: { ...read, at: '2026-12-15T08:00:00.000Z' } }, ctx('lab-prova'));
  assert.equal(late.pallets![0].u, read.at);
  // Lettura sbagliata o di un codice sconosciuto: anche questa nello storico, lo stato non cambia.
  const wrong = applyAction(after, { type: 'pallet.read', read: { at: NOW, code: 'P2699999999', esito: 'att', why: PEDANE.notThat } }, ctx('lab-prova'));
  assert.deepEqual(wrong.pallets, after.pallets);
  assert.equal(wrong.audit.at(-1)!.action, 'pallet.read');
  // Lettura non valida: rifiutata, mai indovinata.
  assert.throws(() => applyAction(after, { type: 'pallet.read', read: { at: 'adesso', code: 'P1', esito: 'ok' } as PalletRead }, ctx()), /Lettura non valida/);
  // Spento di nuovo: niente si perde.
  const off = applyAction(after, { type: 'pallet.config', on: false }, ctx());
  assert.deepEqual(off.pallets, after.pallets);
  assert.throws(() => applyAction(off, { type: 'pallet.read', read }, ctx()), /Pedane spente/);
  assert.deepEqual(applyAction(off, { type: 'pallet.config', on: true }, ctx()).pallets, after.pallets);
});

test('coda dell\u2019iPad: più scansioni nello stesso salvataggio = una riga pallet.read ciascuna, in ordine', () => {
  const on = applyAction(initialState(), { type: 'pallet.config', on: true }, ctx());
  const before: State = { ...on, pallets: [{ c: 'P2612150031', s: 'c', r: [['lot-1', 54]], l: 'LA03' }, { c: 'P2612150032', s: 'c', r: [['lot-1', 20]], l: 'LA04' }] };
  // Ordine unico: Foglio di carico → pedana da cui togli → dove metti; qui solo le prime due, gesto a metà.
  const earlier: PalletRead[] = [{ at: '2026-12-15T08:00:01.000Z', code: 'ORD-PROVA-7', esito: 'ok' }, { at: '2026-12-15T08:00:05.000Z', code: 'P2612150031', esito: 'ok', dopo: PEDANE.readWhere }];
  const read: PalletRead = { at: '2026-12-15T08:00:09.000Z', code: 'P2612150032', esito: 'att', why: PEDANE.notThat };
  const after = applyAction(before, { type: 'pallet.read', read, earlier }, ctx('lab-prova'));
  const rows = after.audit.slice(before.audit.length);
  assert.deepEqual(rows.map(r => r.action), ['pallet.read', 'pallet.read', 'pallet.read']);
  assert.deepEqual(rows.map(r => parseReadDetail(r.detail)), [...earlier, read]);
  assert.equal(new Set(rows.map(r => r.id)).size, 3, 'identificativi diversi');
  assert.deepEqual(after.pallets!.map(p => p.u), ['2026-12-15T08:00:05.000Z', '2026-12-15T08:00:09.000Z']);
  // Troppe in un salvataggio, o una sola non valida: rifiutato tutto, niente a metà.
  const many = Array.from({ length: 50 }, (_, i) => ({ ...read, at: `2026-12-15T08:${String(i).padStart(2, '0')}:00.000Z` }));
  assert.throws(() => applyAction(before, { type: 'pallet.read', read, earlier: many }, ctx()), /Lettura non valida/);
  assert.throws(() => applyAction(before, { type: 'pallet.read', read, earlier: [{ ...read, esito: 'boh' } as unknown as PalletRead] }, ctx()), /Lettura non valida/);
  assert.throws(() => applyAction(before, { type: 'pallet.read', read, earlier: 'x' } as unknown as Action, ctx()), /Lettura non valida/);
  assert.equal(applyAction(before, { type: 'pallet.read', read, earlier: many.slice(0, 49) }, ctx()).audit.length - before.audit.length, 50);
});

test('validateState: forma delle pedane (codici unici, stati, righe)', () => {
  const s = initialState();
  validateState({ ...s, pallets: [{ c: 'P2612150001', s: 'c', r: [['l', 54]] }], palletCfg: { on: true, seq: 1, blank: 20 } });
  assert.throws(() => validateState({ ...s, pallets: [{ c: 'P2612150001', s: 'c', r: [] }, { c: 'P2612150001', s: 'n', r: [] }] }), /codice pedana/);
  assert.throws(() => validateState({ ...s, pallets: [{ c: 'P2612150001', s: 'q' as 'c', r: [] }] }), /stato della pedana/);
  assert.throws(() => validateState({ ...s, pallets: [{ c: 'P2612150001', s: 'c', r: [['l', -1]] }] }), /righe/);
});

// ---------- Permessi ----------

test('permessi: uguali al progetto (architetto.md v3.1 = progetto-pezzi.json)', () => {
  const lab = ['pallet.read', 'pallet.place', 'pallet.move', 'pallet.load', 'pallet.unload', 'pallet.fix', 'pallet.confirm', 'pallet.undo', 'pallet.printed'];
  const admin = ['pallet.config', 'pallet.blank', 'pallet.close', 'pallet.cancel', 'pallet.revive'];
  assert.deepEqual([...PALLET_LAB_ACTIONS], lab); assert.deepEqual([...PALLET_ADMIN_ACTIONS], admin);
  assert.deepEqual([...PALLET_ACTION_TYPES].sort(), [...lab, ...admin].sort());
  for (const t of lab) { assert.ok(canRecord('laboratorio', t), t); assert.ok(canRecordAction('laboratorio', { type: t }), t); }
  for (const t of admin) { assert.ok(!canRecord('laboratorio', t), t); assert.ok(canRecord('amministrazione', t), t); }
  assert.ok(!canRecord('laboratorio', 'vehicle.update'));
});

// ---------- Archivio (7 giorni) e saldo ----------

test('archivio: partite e chiuse da più di 7 giorni vanno in archivio e tornano; senza pedane niente cambia', () => {
  const s = initialState();
  const plain = partition(s, '2026-12-15');
  assert.equal('pallets' in plain.hot, false, 'interruttore mai acceso: lo stato caldo non cambia forma');
  const pallets: CellPallet[] = [
    { c: 'P2612010001', s: 'x', r: [['lot-1', 54]], d: '2026-12-07' },
    { c: 'P2612010002', s: 'x', r: [['lot-1', 54]], d: '2026-12-08' },
    { c: 'P2612010003', s: 'c', r: [['lot-1', 22]], d: '2026-12-01' },
    { c: 'P2612010004', s: 'z', r: [], d: '2026-11-30' },
  ];
  assert.deepEqual(palletsToArchive({ pallets }, '2026-12-15').map(p => p.c), ['P2612010001', 'P2612010004']);
  const { hot, rows } = partition({ ...s, pallets }, '2026-12-15');
  assert.deepEqual(hot.pallets!.map(p => p.c), ['P2612010002', 'P2612010003']);
  assert.deepEqual(rows.filter(r => r.kind === 'pallet').map(r => r.id), ['P2612010001', 'P2612010004']);
  const back = rehydrate(hot, rows.filter(r => r.kind === 'pallet'));
  assert.deepEqual(new Set(back.pallets!.map(p => p.c)), new Set(pallets.map(p => p.c)));
  assert.deepEqual(palletBalance({ pallets }), new Map([['lot-1', 22]]), 'saldo: solo pedane vive');
});

test('backup: una riga d’archivio di una pedana si esporta e si ripristina', async () => {
  const { commit, readWorkspace } = await import('../lib/server/workspace.ts');
  const { exportBackup, restoreBackup, digestOf } = await import('../lib/server/backup.ts');
  const { setEnv, sqliteDb } = await import('./helpers/d1.ts');
  const source = await sqliteDb(); const target = await sqliteDb();
  try {
    setEnv(source.db);
    let version = 0;
    const run = async (action: Action, actor = 'admin-prova') => { const r = await commit(source.db, { action, expectedVersion: version, requestId: `pd-${version}`, actor }); assert.ok(r.ok, r.ok ? '' : r.error); version = r.version; };
    await run({ type: 'pallet.config', on: true });
    await run({ type: 'pallet.read', read: { at: NOW, code: 'P2612150001', esito: 'att', why: PEDANE.notThat } });
    const backup = await exportBackup(source.db);
    assert.ok(backup.data.audit.some((a: { action: string }) => a.action === 'pallet.read'));
    const pallet: CellPallet = { c: 'P2612010001', s: 'x', r: [['lot-1', 54]], d: '2026-12-01' };
    backup.data.archive.push({ kind: 'pallet', id: pallet.c, day: '2026-12-01', ref: '', search: 'p2612010001 lot-1', payload: JSON.stringify(pallet), archived_version: version });
    backup.digest = await digestOf(backup.data);
    setEnv(target.db);
    await restoreBackup(target.db, JSON.parse(JSON.stringify(backup)));
    const { state } = await readWorkspace(target.db);
    assert.equal(state.palletCfg?.on, true);
  } finally { await source.close(); await target.close(); }
});

// ---------- Contratto fra i pezzi ----------

test('contratto: tutte le funzioni esistono e rispondono senza fare niente (vuote finché i pezzi non le riempiono)', () => {
  const s = initialState();
  // nextStep riempito da P4 (tests/pallets-read.test.ts): senza letture aspetta la prima e non fa niente.
  assert.equal(nextStep(s, [], { now: NOW }).action, undefined);
  assert.deepEqual(nextStep(s, [], { now: NOW }).reads, []);
  assert.equal(planMove(s, 'P2612150001', 'LA03').action, undefined);
  assert.equal(planLoad(s, 'F1', 'P2612150001').action, undefined);
  assert.deepEqual(guide(s, 'ord-1', '2026-12-15').rows, []);
  assert.equal(checkLoad(s, 'ord-1', 'P2612150001', '2026-12-15').esito, 'att');
  const copy = structuredClone(s); birthSync(copy, { type: 'pallet.config', on: true }, {}); assert.deepEqual(copy, s);
  assert.deepEqual(sheetQueue(s).codes, []);
  assert.deepEqual(palletIssues(s, '2026-12-15'), []);
  const live = liveModel(s, [{ at: '2026-12-15T08:00:00.000Z', code: 'P1', esito: 'ok' }, { at: '2026-12-15T09:00:00.000Z', code: 'P2', esito: 'fermo' }], '2026-12-15');
  assert.deepEqual(Object.keys(live).sort(), ['daSistemare', 'fermi', 'letture', 'ordini']);
  assert.equal(live.letture[0].code, 'P2', 'nuove in alto');
});

// ---------- Peso (C7) ----------

// C7 deciso (17/12/2026, capo-squadra con il «fai tutto» di Teo): il modello di architetto.md v3.1 pesa circa 287 kB nel
// bench (880 pedane: 400 in cella + 7 giorni di partite e chiuse a 60 al giorno) e già con solo codice, stato e righe circa
// 147 kB, quindi il vecchio tetto di 150 kB non si teneva senza togliere storico o campi utili. Nuovo tetto: 300 kB, prova
// attiva (PALLET_LIMIT di scripts/bench-pallets.ts, lo stesso numero).
test('C7: bench 60 pedane al giorno, 3 righe medie, 30 giorni, 400 in cella: 600 letture al giorno non fanno crescere lo stato', () => {
  const b = bench();
  assert.ok(b.inCell >= 400, `in cella ${b.inCell}`);
  assert.ok(b.readGrowthBytes <= 0, `600 letture: lo stato senza storico cresce di ${b.readGrowthBytes} byte`);
});
test('C7: il bench dice anche il peso minimo (solo codice, stato e righe [lotId, cartoni]) per la decisione sul limite', () => {
  const b = bench();
  assert.ok(b.minBytes > 0 && b.minBytes < b.palletBytes, `minimo ${b.minBytes}, intero ${b.palletBytes}`);
  assert.ok(b.minBytes >= b.hot * 'P2612150001'.length, `minimo ${b.minBytes} per ${b.hot} pedane`);
});
test('C7: parte pedane ≤ 300 kB (bench 60 pedane al giorno, 3 righe medie, 30 giorni, 400 in cella)', () => {
  const b = bench();
  assert.equal(PALLET_LIMIT, 300_000, 'stesso tetto nel bench');
  assert.ok(b.palletBytes <= 300_000, `parte pedane ${b.palletBytes} byte`);
});
