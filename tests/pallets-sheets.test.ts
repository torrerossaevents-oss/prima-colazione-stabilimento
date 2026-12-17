/**
 * Pedane P3 (15/12/2026): Fogli pedana da stampare, blocchetto PEDANA NUOVA, cartello d'ingresso (architetto.md v3.1,
 * «Stampa in ufficio (P3)», criterio C5; casi 1, 2, 6, 27). Tabella entrata → uscita e prova a caso a seme fisso 20261215
 * su 300 sequenze. Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyAction, initialState, type Action, type State } from '../lib/domain.ts';
import { canRecord } from '../lib/permissions.ts';
import type { CellPallet } from '../lib/pallets.ts';
import { FOGLI, PEDANE, parolaVietata, tutteLeScritte } from '../lib/pedane-parole.ts';
import { BLANK_BLOCK, BLANK_WARN, blankWarning, blanksToPrint, findForReprint, lotDay, lotKey, needsSheet, printedKeys, placesFromText, sheetData, sheetMark, sheetQueue, type SheetPallet } from '../lib/pallets-sheets.ts';
import { seeded } from './fixtures/pallets-demo.ts';

const SEME = 20261215;
const NOW = '2026-12-15T09:00:00.000Z';
let k = 0;
const ctx = (actor = 'admin-prova') => ({ now: NOW, id: () => `id-${++k}`, actor });
const act = (s: State, a: unknown) => applyAction(s, a as Action, ctx());
/** «Sì, tutti bene» come lo manda la Magazzino: i codici e l'impronta dei fogli presa al momento della stampa. */
const stampati = (s: State, codes: string[], keys = printedKeys(s, codes)) => act(s, { type: 'pallet.printed', codes, keys });

/** Stato di prova: interruttore acceso, due articoli, tre lotti (L1, L2 dell'articolo X; L3 dell'articolo Y). */
function base(): State {
  let s = initialState();
  s = act(s, { type: 'pallet.config', on: true });
  s.products.push(
    { id: 'pX', code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'cartoni', unitsPerBox: 1, minStock: 0 },
    { id: 'pY', code: 'Y-PROVA', name: 'Treccia PROVA', kind: 'finished', unit: 'cartoni', unitsPerBox: 1, minStock: 0 },
  );
  s.lots.push(
    { id: 'L1', productId: 'pX', code: '261201', expiry: '2027-12-01', area: 'Cella', quantity: 200, blocked: 0 },
    { id: 'L2', productId: 'pX', code: '261210', expiry: '2027-12-10', area: 'Cella', quantity: 200, blocked: 0 },
    { id: 'L3', productId: 'pY', code: '261212', expiry: '2027-12-12', area: 'Cella', quantity: 200, blocked: 0 },
  );
  return s;
}
const pal = (c: string, r: [string, number][], s: CellPallet['s'] = 'c'): CellPallet => ({ c, s, r });
const find = (s: State, c: string) => s.pallets!.find(p => p.c === c) as SheetPallet;
const lotQty = (s: State) => s.lots.map(l => l.quantity);

// ---------- Interruttore spento: tutto come oggi ----------

test('interruttore spento: coda vuota, pallet.printed e pallet.blank rifiutati, nessuna chiave pallets', () => {
  const s = initialState();
  assert.deepEqual(sheetQueue(s), { codes: [], blankLeft: 0 });
  assert.equal(blankWarning(s), false);
  assert.equal('pallets' in s, false);
  assert.throws(() => act(s, { type: 'pallet.printed', codes: ['P2612150001'] }), { message: PEDANE.errOff });
  assert.throws(() => act(s, { type: 'pallet.blank' }), { message: PEDANE.errOff });
  const off = act(base(), { type: 'pallet.config', on: false });
  assert.throws(() => act(off, { type: 'pallet.blank' }), { message: PEDANE.errOff });
});

test('permessi: il laboratorio segna i fogli stampati, il blocchetto è solo dell’amministrazione', () => {
  assert.equal(canRecord('laboratorio', 'pallet.printed'), true);
  assert.equal(canRecord('laboratorio', 'pallet.blank'), false);
  assert.equal(canRecord('amministrazione', 'pallet.blank'), true);
});

// ---------- Tabella entrata → uscita (casi del progetto) ----------

type Row = { caso: string; prima: CellPallet[]; dopo: (s: State) => void; coda: string[]; timbri?: Record<string, string> };
const A = 'P2612150001', B = 'P2612150002', N = 'P2612150091';
const TABELLA: Row[] = [
  { caso: 'nuova nata, mai stampata → in coda senza timbro', prima: [pal(A, [['L1', 54]], 'n')], dopo: () => {}, coda: [A], timbri: { [A]: '' } },
  { caso: '1: B → A Tutta, stesso lotto: nessuna ristampa', prima: [pal(A, [['L1', 30]]), pal(B, [['L1', 24]])],
    dopo: s => { find(s, A).r = [['L1', 54]]; Object.assign(find(s, B), { s: 'z', r: [['L1', 0]], why: 'unita in …0001' }); }, coda: [], timbri: { [A]: 'COPIA' } },
  { caso: '6: A(54) → N 20 per un ordine: A 34 nessuna ristampa, N scritta a mano', prima: [pal(A, [['L1', 54]]), pal(N, [], 'b')],
    dopo: s => { find(s, A).r = [['L1', 34]]; Object.assign(find(s, N), { s: 'k', r: [['L1', 20]], o: 'ord-PROVA' }); }, coda: [], timbri: { [A]: 'COPIA' } },
  { caso: '2: A(L1 30) + B(L2 24) stesso articolo: A mista → AGGIORNATO', prima: [pal(A, [['L1', 30]]), pal(B, [['L2', 24]])],
    dopo: s => { find(s, A).r = [['L1', 30], ['L2', 24]]; Object.assign(find(s, B), { s: 'z', r: [['L2', 0]] }); }, coda: [A], timbri: { [A]: 'AGGIORNATO' } },
  { caso: '3: A(X) + B(Y) per spazio: A mista di articoli → AGGIORNATO', prima: [pal(A, [['L1', 30]]), pal(B, [['L3', 10]])],
    dopo: s => { find(s, A).r = [['L1', 30], ['L3', 10]]; find(s, B).s = 'z'; }, coda: [A], timbri: { [A]: 'AGGIORNATO' } },
  { caso: 'lotto cambiato (L1 → L2) → AGGIORNATO', prima: [pal(A, [['L1', 54]])], dopo: s => { find(s, A).r = [['L2', 54]]; }, coda: [A], timbri: { [A]: 'AGGIORNATO' } },
  { caso: 'mista che torna di un solo lotto → AGGIORNATO (il foglio diceva due lotti)', prima: [pal(A, [['L1', 30], ['L2', 24]])], dopo: s => { find(s, A).r = [['L1', 30], ['L2', 0]]; }, coda: [A], timbri: { [A]: 'AGGIORNATO' } },
  { caso: 'solo cartoni in più, stesso lotto: nessuna ristampa', prima: [pal(A, [['L1', 30]])], dopo: s => { find(s, A).r = [['L1', 54]]; }, coda: [] },
  { caso: 'pedana partita o chiusa: mai in coda', prima: [pal(A, [['L1', 30]]), pal(B, [['L1', 24]])], dopo: s => { find(s, A).s = 'x'; find(s, A).r = [['L2', 30]]; find(s, B).s = 'z'; find(s, B).r = [['L2', 1]]; }, coda: [] },
];

for (const row of TABELLA) {
  test(`tabella: ${row.caso}`, () => {
    let s = base();
    s.pallets!.push(...structuredClone(row.prima));
    const before = lotQty(s);
    // Il primo foglio di tutte le pedane è stampato (tranne il caso «mai stampata»).
    if (row.caso.startsWith('nuova')) row.dopo(s);
    else {
      const all = s.pallets!.map(p => p.c);
      s = stampati(s, all);
      row.dopo(s);
    }
    assert.deepEqual(sheetQueue(s).codes, row.coda);
    for (const [code, mark] of Object.entries(row.timbri ?? {})) assert.equal(sheetMark(find(s, code)), mark, code);
    assert.deepEqual(lotQty(s), before, 'il lotto non cambia');
    // Dopo «Sì, tutti bene» la coda è vuota e una ristampa porta COPIA.
    if (row.coda.length) {
      s = stampati(s, row.coda);
      assert.deepEqual(sheetQueue(s).codes, []);
      for (const c of row.coda) assert.equal(sheetMark(find(s, c)), 'COPIA');
    }
  });
}

test('pallet.printed: contatore, ora, storico con le ultime 4 cifre; codici sbagliati rifiutati senza cambiare niente', () => {
  let s = base();
  s.pallets!.push(pal(A, [['L1', 54]], 'n'), pal(B, [['L2', 54]], 'n'));
  s = stampati(s, [A, B, A]);
  assert.equal(find(s, A).f, 1); assert.equal(find(s, A).fs, NOW);
  assert.equal(s.audit.at(-1)!.action, 'pallet.printed');
  assert.equal(s.audit.at(-1)!.detail, 'Fogli pedana stampati: 2 (…0001, …0002)');
  s = stampati(s, [A]);
  assert.equal(find(s, A).f, 2);
  for (const bad of [[], ['P1'], [A, 'P2612159999'], 'P2612150001', [42], Array(201).fill(A)]) {
    const copy = structuredClone(s);
    assert.throws(() => act(s, { type: 'pallet.printed', codes: bad }));
    assert.deepEqual(s, copy);
  }
});

// ---------- Corsa fra la stampa e il «Sì» (collaudo P3, difetto 1) ----------

test('corsa: il foglio esce con solo L1, la pedana diventa mista prima del «Sì»: torna in coda AGGIORNATO', () => {
  let s = base();
  s.pallets!.push(pal(A, [['L1', 54]]));
  const keys = printedKeys(s, [A]); // impronta della carta uscita adesso
  assert.deepEqual(sheetData(s, A)!.rows.map(r => r.lotId), ['L1']);
  find(s, A).r.push(['L2', 10]); // in cella diventa mista mentre l'ufficio guarda i fogli
  s = stampati(s, [A], keys);
  assert.deepEqual(sheetQueue(s).codes, [A], 'la carta dice solo L1: va ristampata');
  assert.equal(sheetMark(find(s, A)), 'AGGIORNATO');
  // Se invece cambiano solo i cartoni prima del «Sì», niente ristampa.
  let t = base();
  t.pallets!.push(pal(A, [['L1', 54]]));
  const k2 = printedKeys(t, [A]);
  find(t, A).r = [['L1', 40]];
  t = stampati(t, [A], k2);
  assert.deepEqual(sheetQueue(t).codes, []);
});

test('corsa: foglio PEDANA NUOVA stampato bianco, la pedana nasce prima del «Sì»: resta un foglio scritto a mano', () => {
  let s = base();
  s.pallets!.push(pal(N, [], 'b'));
  const keys = printedKeys(s, [N]);
  assert.deepEqual(keys, ['']);
  const p = find(s, N); p.s = 'c'; p.r = [['L1', 20]];
  s = stampati(s, [N], keys);
  assert.deepEqual(sheetQueue(s).codes, [], 'righe scritte a mano: nessuna ristampa automatica');
});

test('pallet.printed: impronte mancanti o sbagliate rifiutate senza cambiare niente', () => {
  const s = base();
  s.pallets!.push(pal(A, [['L1', 54]]), pal(B, [['L2', 54]]));
  const ok = printedKeys(s, [A, B]);
  for (const keys of [undefined, [], [ok[0]], [...ok, ok[0]], 'abc', [ok[0], 42], [ok[0], 'TROPPOLUNGA'], [ok[0], 'AB<1'], [ok[0], null]]) {
    const copy = structuredClone(s);
    assert.throws(() => act(s, { type: 'pallet.printed', codes: [A, B], keys }), { message: FOGLI.errPrinted }, JSON.stringify(keys));
    assert.deepEqual(s, copy);
  }
});

test('proprietà corsa (seme 20261216, 300 sequenze): dopo il «Sì» la coda confronta la carta uscita, non la pedana del momento', () => {
  const r = seeded(SEME + 1);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const LOTS = ['L1', 'L2', 'L3'];
  const lotsNow = (p: CellPallet) => [...new Set(p.r.filter(([, n]) => n > 0).map(([l]) => l))].sort().join('|');
  let changed = 0, checks = 0;
  for (let giro = 0; giro < 300; giro++) {
    let s = base();
    const count = 1 + Math.floor(r() * 6);
    for (let i = 1; i <= count; i++) s.pallets!.push(pal(`P26121500${String(i).padStart(2, '0')}`, [[pick(LOTS), 1 + Math.floor(r() * 72)]], pick(['n', 'c', 'k'] as const)));
    if (r() < 0.4) s = act(s, { type: 'pallet.blank' });
    const before = lotQty(s);
    const codes = sheetQueue(s).codes.concat(blanksToPrint(s));
    // Carta uscita: lotti di ogni foglio (null = foglio bianco).
    const paper = new Map(codes.map(c => { const p = find(s, c); return [c, p.s === 'b' ? null : lotsNow(p)] as const; }));
    const keys = printedKeys(s, codes);
    // Fra la stampa e il «Sì» la cella lavora: da 0 a 3 cambi a caso.
    for (let m = Math.floor(r() * 4); m > 0; m--) {
      const p = pick(s.pallets!);
      const op = Math.floor(r() * 4);
      if (op === 0 && p.s !== 'b' && p.r.length) p.r[0][1] = 1 + Math.floor(r() * 72); // solo cartoni
      else if (op === 1 && p.s !== 'b') p.r.push([pick(LOTS), 1 + Math.floor(r() * 20)]); // diventa mista
      else if (op === 2 && p.s !== 'b' && p.r.length) p.r[0][0] = pick(LOTS); // lotto cambiato
      else if (op === 3 && p.s === 'b') { p.s = 'c'; p.r = [[pick(LOTS), 1 + Math.floor(r() * 30)]]; } // nasce da PEDANA NUOVA
    }
    if (!codes.length) continue;
    s = stampati(s, codes, keys);
    const q = sheetQueue(s).codes;
    for (const c of codes) {
      const p = find(s, c);
      const printedLots = paper.get(c);
      const expected = printedLots !== null && (p.s === 'n' || p.s === 'c' || p.s === 'k') && lotsNow(p) !== '' && printedLots !== lotsNow(p);
      if (expected) changed++;
      assert.equal(q.includes(c), expected, `giro ${giro} ${c}: carta ${printedLots} ora ${lotsNow(p)}`);
      if (expected) assert.equal(sheetMark(p), 'AGGIORNATO');
      checks++;
    }
    assert.deepEqual(lotQty(s), before, 'il lotto non cambia');
  }
  assert.ok(changed > 30, `pedane cambiate fra stampa e «Sì»: ${changed}`);
  assert.ok(checks > 600, `controlli ${checks}`);
});

// ---------- Blocchetto PEDANA NUOVA (caso 27) ----------

test('27: blocchetto da 20, avviso a 5 rimasti, finito', () => {
  let s = base();
  assert.equal(blankWarning(s), true, 'nessun foglio bianco: avviso subito');
  s = act(s, { type: 'pallet.blank' });
  const blanks = s.pallets!.filter(p => p.s === 'b');
  assert.equal(blanks.length, BLANK_BLOCK);
  assert.equal(new Set(blanks.map(p => p.c)).size, 20, 'codici unici');
  assert.ok(blanks.every(p => /^P261215\d{4}$/.test(p.c) && p.r.length === 0));
  assert.equal(s.palletCfg!.blank, 20);
  assert.deepEqual(sheetQueue(s), { codes: [], blankLeft: 20 });
  assert.deepEqual(blanksToPrint(s), blanks.map(p => p.c).sort());
  assert.match(s.audit.at(-1)!.detail, /^Blocchetto PEDANA NUOVA: 20 fogli, da …\d{4} a …\d{4}$/);
  s = stampati(s, blanks.map(p => p.c));
  assert.deepEqual(blanksToPrint(s), []);
  // Il magazziniere usa i fogli uno alla volta (P4/P5 fanno nascere la pedana: qui si simula).
  const use = (n: number) => { for (const p of s.pallets!.filter(x => x.s === 'b').slice(0, n)) { p.s = 'c'; p.r = [['L1', 10]]; } };
  use(14); assert.equal(sheetQueue(s).blankLeft, 6); assert.equal(blankWarning(s), false);
  use(1); assert.equal(sheetQueue(s).blankLeft, BLANK_WARN); assert.equal(blankWarning(s), true, 'a 5: «Stampa il blocchetto»');
  use(5); assert.equal(sheetQueue(s).blankLeft, 0); assert.equal(blankWarning(s), true, 'finito');
  assert.deepEqual(sheetQueue(s).codes, [], 'le pedane nate dai fogli bianchi non entrano in coda');
  // Un altro blocchetto: 20 codici nuovi, mai uno già usato.
  const used = new Set(s.pallets!.map(p => p.c));
  s = act(s, { type: 'pallet.blank' });
  const fresh = s.pallets!.filter(p => p.s === 'b').map(p => p.c);
  assert.equal(fresh.length, 20);
  assert.ok(fresh.every(c => !used.has(c)));
  assert.equal(blankWarning(s), false);
});

// ---------- Dati del foglio ----------

test('dati del foglio: articolo, lotto, scadenza, giorno di produzione dal lotto, totale, mista', () => {
  const s = base();
  s.pallets!.push(pal(A, [['L1', 30], ['L3', 24]]), pal(B, [['L2', 54]], 'n'), pal(N, [], 'b'));
  find(s, A).l = 'LA03';
  const a = sheetData(s, A)!;
  assert.equal(a.kind, 'pallet'); assert.equal(a.mixed, true); assert.equal(a.total, 54); assert.equal(a.place, 'LA03');
  assert.deepEqual(a.rows[0], { lotId: 'L1', lot: '261201', product: 'Cornetto PROVA', productCode: 'X-PROVA', cartons: 30, expiry: '01/12/2027', produced: '01/12/2026' });
  assert.equal(sheetData(s, B)!.mixed, false);
  assert.equal(sheetData(s, N)!.kind, 'blank');
  assert.equal(sheetData(s, 'P2612159999'), undefined);
  assert.equal(lotDay('261332'), ''); assert.equal(lotDay('ABC'), ''); assert.equal(lotDay('270228'), '28/02/2027');
});

test('ristampa a mano: codice intero o ultime 4 cifre, mai pedane partite o chiuse', () => {
  const s = base();
  s.pallets!.push(pal(A, [['L1', 30]]), pal('P2612140001', [['L1', 3]]), pal(B, [['L1', 1]], 'x'));
  assert.equal(findForReprint(s, '0001'), A, 'la più recente');
  assert.equal(findForReprint(s, 'p2612140001'), 'P2612140001');
  assert.equal(findForReprint(s, '0002'), undefined, 'partita');
  assert.equal(findForReprint(s, '12'), undefined);
  assert.equal(findForReprint(s, '<script>'), undefined);
});

test('cartelli dei posti: la pistola o la mano scrivono LA03, L-A03, la03; il resto è segnalato', () => {
  assert.deepEqual(placesFromText('LA01 la02, L-A03;L/B01 LA01 XX9 posto'), { places: ['LA01', 'LA02', 'LA03', 'LB01'], bad: ['XX9', 'posto'] });
});

// ---------- Cartello d'ingresso (testo v3.1) e parole ----------

test('cartello d’ingresso: le 5 righe di architetto.md v3.1, senza parole vietate', () => {
  const V31 = "1. Leggi la pedana da cui togli i cartoni. 2. Poi leggi dove metti: posto, pedana o PEDANA NUOVA. 3. Per un ordine: prima il Foglio di carico, poi vai dove dice l'iPad e fai 1 e 2. 4. Un bip: va bene. Due bip: guarda l'iPad. Tre bip: FERMO. 5. All'uscita guarda l'iPad: Riepilogo.";
  assert.equal(FOGLI.entrySign.length, 5);
  assert.equal(FOGLI.entrySign.join(' ').replace(/’/g, "'"), V31);
  for (const line of FOGLI.entrySign) assert.equal(parolaVietata(line), undefined, line);
});

test('Foglio pedana: nessuna frase su temperatura o conservazione (non è nel progetto né nei Fatti fissi; collaudo P3, difetto 2)', () => {
  for (const text of (Object.values(FOGLI) as unknown[]).filter((v): v is string => typeof v === 'string')) assert.doesNotMatch(text, /surgelat|conservar|°C/i, text);
  assert.equal('frozen' in FOGLI, false);
  assert.doesNotMatch(readFileSync(new URL('../components/pedane-foglio.tsx', import.meta.url), 'utf8'), /surgelat|conservar|°C|FOGLI\.frozen/i, 'il foglio stampato non scrive la frase');
});

test('parole dei fogli: tutte nel vocabolario, nessuna vietata, «posto» mai accanto a «camion»', () => {
  const all = tutteLeScritte();
  for (const line of FOGLI.entrySign) assert.ok(all.includes(line), 'il controllo comune vede anche le righe del cartello');
  for (const text of all) {
    assert.equal(parolaVietata(text), undefined, text);
    assert.doesNotMatch(text, /posto[^.]{0,12}camion|camion[^.]{0,12}posto/i, text);
  }
});

// ---------- Prova a caso: 300 sequenze a seme fisso ----------

test('proprietà (seme 20261215, 300 sequenze): coda giusta, solo AGGIORNATO o primo foglio, i cartoni non ristampano, lotto invariato', () => {
  const r = seeded(SEME);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const LOTS = ['L1', 'L2', 'L3'];
  let checks = 0;
  for (let giro = 0; giro < 300; giro++) {
    let s = base();
    const count = 1 + Math.floor(r() * 6);
    for (let i = 1; i <= count; i++) s.pallets!.push(pal(`P26121500${String(i).padStart(2, '0')}`, [[pick(LOTS), 1 + Math.floor(r() * 72)]], pick(['n', 'c', 'k'] as const)));
    if (r() < 0.5) s = act(s, { type: 'pallet.blank' });
    const before = lotQty(s);
    // Modello indipendente: lotti del foglio stampato (undefined = mai stampato, null = foglio bianco).
    const sheet = new Map<string, string[] | null | undefined>();
    for (const p of s.pallets!) sheet.set(p.c, undefined);
    const lotsNow = (p: CellPallet) => [...new Set(p.r.filter(([, n]) => n > 0).map(([l]) => l))].sort();
    for (let step = 0; step < 12; step++) {
      const p = pick(s.pallets!);
      const op = Math.floor(r() * 7);
      if (op === 0) { // stampa tutta la coda e conferma
        const codes = sheetQueue(s).codes.concat(blanksToPrint(s));
        if (codes.length) { s = stampati(s, codes); for (const c of codes) { const q = find(s, c); sheet.set(c, q.s === 'b' ? null : lotsNow(q)); } }
      } else if (op === 1 && p.s !== 'b' && p.r.length) { p.r[0][1] = Math.max(1, p.r[0][1] + Math.floor(r() * 21) - 10); } // solo cartoni
      else if (op === 2 && p.s !== 'b') { p.r.push([pick(LOTS), 1 + Math.floor(r() * 20)]); } // lotto in più (mista)
      else if (op === 3 && p.s !== 'b' && p.r.length) { p.r[0][0] = pick(LOTS); } // lotto cambiato
      else if (op === 4 && p.s === 'b') { p.s = pick(['c', 'k'] as const); p.r = [[pick(LOTS), 1 + Math.floor(r() * 30)]]; } // nasce da PEDANA NUOVA
      else if (op === 5) { p.s = pick(['x', 'z'] as const); } // partita o chiusa
      else if (op === 6) { const c = findForReprint(s, p.c.slice(-4)); if (c && find(s, c).s !== 'b') { const mark = sheetMark(find(s, c)); s = stampati(s, [c]); sheet.set(c, lotsNow(find(s, c))); if (mark === 'COPIA') checks++; } }
      // Controllo contro il modello indipendente, pedana per pedana.
      const q = sheetQueue(s).codes;
      for (const x of s.pallets!) {
        const printedLots = sheet.get(x.c);
        const live = x.s === 'n' || x.s === 'c' || x.s === 'k';
        const lots = lotsNow(x);
        let expected: boolean;
        if (!live || printedLots === null || !lots.length) expected = false;
        else if (printedLots === undefined) expected = true;
        else expected = printedLots.join('|') !== lots.join('|');
        assert.equal(q.includes(x.c), expected, `giro ${giro} passo ${step} ${x.c}`);
        assert.equal(needsSheet(x as SheetPallet), expected);
        if (expected) assert.equal(sheetMark(x as SheetPallet), printedLots === undefined ? '' : 'AGGIORNATO');
        checks++;
      }
      assert.deepEqual(q, [...q].sort(), 'in ordine di codice');
      assert.equal(sheetQueue(s).blankLeft, s.pallets!.filter(x => x.s === 'b').length);
    }
    assert.deepEqual(lotQty(s), before, 'nessuna azione dei fogli cambia il lotto');
    // Peso: l'impronta dei lotti resta corta (C7).
    for (const x of s.pallets! as SheetPallet[]) if (x.fl !== undefined) assert.ok(x.fl.length <= 7, x.fl);
  }
  assert.ok(checks > 3000, `controlli ${checks}`);
});

test('impronta dei lotti: stessi lotti in altro ordine o con altri cartoni = stessa impronta', () => {
  assert.equal(lotKey(pal(A, [['L1', 3], ['L2', 4]])), lotKey(pal(A, [['L2', 40], ['L1', 1], ['L1', 2]])));
  assert.notEqual(lotKey(pal(A, [['L1', 3]])), lotKey(pal(A, [['L2', 3]])));
  assert.notEqual(lotKey(pal(A, [['L1', 3]])), '', 'mai uguale al segno del foglio bianco');
});
