/**
 * Pedane P3b (17/12/2026): Foglio pedana stampato da chi segue la produzione, dalla pagina «Produzione» del gestionale
 * (lib/pallets-linea.ts, components/pedane-magazzino.tsx `PedaneNate`); mai dall'iPad della Linea (Teo, 17/12).
 * Tabella dei casi (almeno 12): interruttore spento, 0 pedane nate, una chiusura, lavorazione corretta dopo, ristampa
 * (COPIA), due lavorazioni chiuse di fila, stampa annullata → «No», Sì non salvato, AGGIORNATO, pedana di ieri, pedana
 * nata da PEDANA NUOVA, pedana già stampata in ufficio. In più: permesso del laboratorio, parole vietate, prova a caso
 * a seme fisso su 300 sequenze; la pagina della Linea non carica niente dei fogli. Solo dati di prova.
 */
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type Context, type State } from '../lib/domain.ts';
import { LINEA_START, lineaAnswer, lineaPrint, lineaSheets, lineaView, type LineaFlow, type LineaView } from '../lib/pallets-linea.ts';
import { printedKeys, sheetData, sheetQueue } from '../lib/pallets-sheets.ts';
import { canRecord } from '../lib/permissions.ts';
import { LINEA, PEDANE, parolaVietata, tutteLeScritte } from '../lib/pedane-parole.ts';

const TODAY = '2026-12-15';
const NOW = '2026-12-15T09:00:00.000Z';
let seq = 0;
const ctx = (now = NOW): Context => ({ now, id: () => `id-${++seq}`, actor: 'linea-prova' });
const act = (s: State, a: Action, now = NOW) => applyAction(s, a, ctx(now));

function base(on = true): State {
  let s = act(initialState(), { type: 'product.add', product: { code: 'PROVA01', name: 'Cornetto PROVA', kind: 'finished', unit: 'confezioni', unitsPerBox: 12, minStock: 0, cartonsPerLayer: 9, layersPerPallet: 6 } });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: 'LOT-PROVA', expiry: '2027-12-31', area: 'Area PROVA', quantity: 12 } });
  s.settings = { productionArea: 'Area PROVA' };
  if (on) s = act(s, { type: 'pallet.config', on: true });
  return s;
}
function produce(s: State, cartons: number, now = NOW): State {
  s = act(s, { type: 'production.start', code: 'PROVA01', operator: 'Operatore PROVA', ident: 'I1', lotCode: now.slice(2, 10).replace(/-/g, ''), expiry: '2027-12-15' }, now);
  const id = s.sessions.find(x => x.status === 'active')!.id;
  if (cartons) s = act(s, { type: 'production.count', sessionId: id, cartons }, now);
  return act(s, { type: 'production.close', sessionId: id }, now);
}
const lastSession = (s: State) => s.sessions[s.sessions.length - 1];
const adjust = (s: State, delta: number) => act(s, { type: 'production.adjust', sessionId: lastSession(s).id, delta, reason: 'Conta PROVA', responsible: 'Resp PROVA' }, '2026-12-15T10:05:00.000Z');
/** Il gesto di chi segue la produzione: tasto, stampa del browser, risposta. Il Sì va al server con l'impronta presa alla stampa. */
function press(s: State, flow: LineaFlow, codes: string[]): LineaFlow { return lineaPrint(flow, s, codes); }
function answer(s: State, flow: LineaFlow, ok: boolean): { s: State; flow: LineaFlow } {
  if (!ok) return { s, flow: lineaAnswer(flow, false) };
  const next = act(s, { type: 'pallet.printed', codes: flow.codes, keys: flow.keys } as unknown as Action, '2026-12-15T09:30:00.000Z');
  return { s: next, flow: lineaAnswer(flow, true, true) };
}
const view = (s: State, flow: LineaFlow, today = TODAY): LineaView => lineaView(lineaSheets(s, today), flow);

type Caso = { caso: string; run: () => { got: LineaView; codes?: number; extra?: () => void }; want: LineaView; codes?: number };
const CASI: Caso[] = [
  { caso: '1 interruttore spento: nessun riquadro, nessuna pedana', want: { kind: 'nulla' }, run: () => {
    const s = produce(base(false), 130);
    assert.equal(lineaSheets(s, TODAY), null);
    assert.equal(s.pallets, undefined);
    return { got: view(s, LINEA_START) };
  } },
  { caso: '2 acceso, 0 pedane nate (chiusa a 0 cartoni): nessun tasto', want: { kind: 'nulla' }, run: () => ({ got: view(produce(base(), 0), LINEA_START) }) },
  { caso: '3 una chiusura da 130 cartoni: tasto «Stampa i fogli pedana (3)»', want: { kind: 'stampa', n: 3, no: false }, run: () => ({ got: view(produce(base(), 130), LINEA_START) }) },
  { caso: '4 stampa → domanda «I fogli sono usciti bene?»', want: { kind: 'domanda', n: 3 }, run: () => {
    const s = produce(base(), 130);
    return { got: view(s, press(s, LINEA_START, lineaSheets(s, TODAY)!.codes)) };
  } },
  { caso: '5 Sì: fogli segnati, «Dopo: attacca…», coda dell’ufficio vuota', want: { kind: 'fatto', n: 3 }, run: () => {
    const s0 = produce(base(), 130);
    const { s, flow } = answer(s0, press(s0, LINEA_START, lineaSheets(s0, TODAY)!.codes), true);
    assert.deepEqual(sheetQueue(s).codes, []);
    assert.ok(s.pallets!.every(p => p.f === 1));
    return { got: view(s, flow) };
  } },
  { caso: '6 stampa annullata → «No»: restano da stampare, tasto di nuovo con l’avviso', want: { kind: 'stampa', n: 3, no: true }, run: () => {
    const s0 = produce(base(), 130);
    const { s, flow } = answer(s0, press(s0, LINEA_START, lineaSheets(s0, TODAY)!.codes), false);
    assert.equal(s, s0, 'nessuna azione al server');
    assert.ok(s.pallets!.every(p => !p.f));
    assert.equal(sheetQueue(s).codes.length, 3, 'anche la coda dell’ufficio li ha ancora');
    return { got: view(s, flow) };
  } },
  { caso: '7 Sì non salvato (rete): si resta alla domanda', want: { kind: 'domanda', n: 3 }, run: () => {
    const s = produce(base(), 130);
    return { got: view(s, lineaAnswer(press(s, LINEA_START, lineaSheets(s, TODAY)!.codes), true, false)) };
  } },
  { caso: '8 ristampa dopo il Sì: stessi fogli con COPIA, poi Sì di nuovo (contatore 2)', want: { kind: 'fatto', n: 3 }, run: () => {
    const s0 = produce(base(), 130);
    let { s, flow } = answer(s0, press(s0, LINEA_START, lineaSheets(s0, TODAY)!.codes), true);
    flow = press(s, flow, flow.last);
    assert.equal(flow.step, 'domanda');
    assert.ok(flow.codes.every(c => sheetData(s, c)!.mark === 'COPIA'));
    ({ s, flow } = answer(s, flow, true));
    assert.ok(s.pallets!.every(p => p.f === 2));
    return { got: view(s, flow) };
  } },
  { caso: '9 due lavorazioni chiuse di fila senza stampare: il tasto conta tutte e due (3 + 2)', want: { kind: 'stampa', n: 5, no: false }, run: () => {
    const s = produce(produce(base(), 130), 60, '2026-12-15T11:00:00.000Z');
    assert.equal(new Set(s.pallets!.map(p => p.src)).size, 2);
    return { got: view(s, LINEA_START) };
  } },
  { caso: '10 due di fila, la prima già stampata: solo le 2 nuove', want: { kind: 'stampa', n: 2, no: false }, run: () => {
    const s0 = produce(base(), 130);
    const { s } = answer(s0, press(s0, LINEA_START, lineaSheets(s0, TODAY)!.codes), true);
    return { got: view(produce(s, 60, '2026-12-15T11:00:00.000Z'), LINEA_START) };
  } },
  { caso: '11 lavorazione corretta dopo (+40): la pedana nuova appare; il resto cambiato di cartoni no', want: { kind: 'stampa', n: 1, no: false }, run: () => {
    const s0 = produce(base(), 130);
    const { s } = answer(s0, press(s0, LINEA_START, lineaSheets(s0, TODAY)!.codes), true);
    const after = adjust(s, 40); // 54, 54, 54 (resto 22 → 54), 8 nuova
    assert.equal(after.pallets!.filter(p => p.s !== 'z').length, 4);
    return { got: view(after, LINEA_START) };
  } },
  { caso: '12 lavorazione corretta dopo (−5) a fogli stampati: niente da ristampare (cartoni a mano)', want: { kind: 'nulla' }, run: () => {
    const s0 = produce(base(), 130);
    const { s } = answer(s0, press(s0, LINEA_START, lineaSheets(s0, TODAY)!.codes), true);
    return { got: view(adjust(s, -5), LINEA_START) };
  } },
  { caso: '13 lotto cambiato dopo la stampa: AGGIORNATO, torna sul tasto', want: { kind: 'stampa', n: 1, no: false }, run: () => {
    const s0 = produce(base(), 60);
    const { s } = answer(s0, press(s0, LINEA_START, lineaSheets(s0, TODAY)!.codes), true);
    const t = structuredClone(s); t.pallets![0].r = [[t.pallets![0].r[0][0], 30], ['lotto-altro-PROVA', 24]];
    t.lots.push({ ...t.lots[0], id: 'lotto-altro-PROVA', code: '261214' });
    assert.equal(sheetData(t, t.pallets![0].c)!.mark, 'AGGIORNATO');
    return { got: view(t, LINEA_START) };
  } },
  // Revisione #89 (reparto, 17/12): dopo mezzanotte i fogli di ieri non spariscono più dal tasto; quelli di due giorni fa
  // restano alla coda dell'ufficio (tests/rev89-r4-fogli.test.ts, casi 12 e 12b).
  { caso: '14 pedane nate ieri e non stampate: ancora nel tasto di Produzione (dopo mezzanotte)', want: { kind: 'stampa', n: 3, no: false }, run: () => {
    const s = produce(base(), 130, '2026-12-14T09:00:00.000Z');
    assert.equal(sheetQueue(s).codes.length, 3);
    return { got: view(s, LINEA_START) };
  } },
  { caso: '15 fogli già stampati in ufficio (riserva): niente nel tasto di Produzione', want: { kind: 'nulla' }, run: () => {
    const s0 = produce(base(), 130);
    const codes = sheetQueue(s0).codes;
    return { got: view(act(s0, { type: 'pallet.printed', codes, keys: printedKeys(s0, codes) } as unknown as Action), LINEA_START) };
  } },
  { caso: '16 corsa: il lotto cambia fra la stampa e il Sì → torna AGGIORNATO (impronta della carta)', want: { kind: 'stampa', n: 1, no: false }, run: () => {
    const s0 = produce(base(), 60);
    const flow = press(s0, LINEA_START, lineaSheets(s0, TODAY)!.codes);
    const t = structuredClone(s0); t.pallets![0].r = [[t.pallets![0].r[0][0], 30], ['lotto-altro-PROVA', 24]];
    t.lots.push({ ...t.lots[0], id: 'lotto-altro-PROVA', code: '261214' });
    const { s } = answer(t, flow, true);
    return { got: view(s, LINEA_START) };
  } },
];

for (const c of CASI) test(`P3b caso ${c.caso}`, () => { assert.deepEqual(c.run().got, c.want); });

test('P3b: almeno 12 casi nella tabella', () => { assert.ok(CASI.length >= 12); });

test('P3b: il laboratorio (chi segue la produzione) segna i fogli stampati; il blocchetto resta dell’amministrazione', () => {
  assert.equal(canRecord('laboratorio', 'pallet.printed'), true);
  assert.equal(canRecord('laboratorio', 'pallet.blank'), false);
  assert.equal(canRecord('laboratorio', 'pallet.config'), false);
});

test('P3b: parole del tasto in Produzione, nessuna parola vietata', () => {
  assert.equal(LINEA.printSheets(3), 'Stampa i fogli pedana (3)');
  assert.equal(LINEA.sheetsOk, 'I fogli sono usciti bene?');
  assert.equal(LINEA.next, 'Dopo: attacca i fogli alle pedane');
  assert.equal(PEDANE.nextText(PEDANE.attachSheets), LINEA.next);
  const all = tutteLeScritte();
  for (const w of [LINEA.printSheets(1), LINEA.no, LINEA.stillToPrint, LINEA.help, LINEA.reprint]) assert.ok(all.includes(w), w);
  for (const w of all) assert.equal(parolaVietata(w), undefined, w);
});

/** Prova a caso, seme fisso, 300 sequenze: il tasto conta sempre le nate oggi da stampare; mai un foglio segnato senza Sì. */
const SEME = 20261217;
function rng(seed: number) { let x = seed >>> 0; return () => { x = (x + 0x6D2B79F5) >>> 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
test('P3b: prova a caso su 300 sequenze (seme 20261217): chiusure, stampe, Sì, No, correzioni', () => {
  const r = rng(SEME); const seen = { stampa: 0, si: 0, no: 0 };
  for (let k = 0; k < 300; k++) {
    let s = base(); let flow = LINEA_START; let hour = 6;
    const steps = 4 + Math.floor(r() * 10);
    for (let i = 0; i < steps; i++) {
      const pick = r(); const before = structuredClone(s.pallets ?? []);
      const at = `2026-12-15T${String(hour).padStart(2, '0')}:${String(i).padStart(2, '0')}:00.000Z`;
      if (pick < 0.35) { s = produce(s, Math.floor(r() * 140), at); hour = Math.min(hour + 1, 20); flow = lineaAnswer(flow, false); flow = LINEA_START; }
      else if (pick < 0.55) { const sh = lineaSheets(s, TODAY)!; flow = press(s, flow, sh.codes); }
      else if (pick < 0.8) {
        if (flow.step === 'domanda') { const ok = r() < 0.6; ({ s, flow } = answer(s, flow, ok)); seen[ok ? 'si' : 'no']++; if (!ok) assert.deepEqual(s.pallets, before, 'No: niente cambia'); }
      } else if (s.sessions.some(x => x.status === 'closed') && lastSession(s).status === 'closed') {
        const delta = Math.floor(r() * 60) - 20; if (delta) { try { s = adjust(s, delta); } catch { /* correzione rifiutata dal dominio: va bene */ } }
      }
      const sh = lineaSheets(s, TODAY)!;
      const want = sheetQueue(s).codes.filter(c => sh.born.includes(c));
      assert.deepEqual(sh.codes, want, `seq ${k} passo ${i}: il tasto = le nate oggi della coda`);
      const v = lineaView(sh, flow);
      if (flow.step !== 'domanda') assert.equal(v.kind === 'stampa' ? v.n : 0, sh.codes.length, `seq ${k} passo ${i}`);
      if (v.kind === 'stampa') seen.stampa++;
    }
  }
  assert.ok(seen.stampa > 100 && seen.si > 40 && seen.no > 30, JSON.stringify(seen));
});

/**
 * Teo, 17/12: sull'iPad della Linea gli operatori usano solo Avvia, CHIUDI e «Ultima etichetta». Si seguono gli import
 * della pagina /linea (app/linea/page.tsx): nessun file dei Fogli pedana e nessuna scritta «fogli pedana» nei componenti.
 * La prova a video è in tests/ui/produzione-fogli.mjs (interruttore acceso, fogli da stampare, /linea senza «fogli pedana»).
 */
test('P3b: la pagina della Linea non carica il tasto dei fogli pedana', () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const seen = new Set<string>(); const todo = [join(root, 'app', 'linea', 'page.tsx')];
  while (todo.length) {
    const file = todo.pop()!; if (seen.has(file)) continue; seen.add(file);
    for (const m of readFileSync(file, 'utf8').matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const bare = resolve(dirname(file), m[1]).replace(/\.(ts|tsx)$/, '');
      const hit = ['.tsx', '.ts', '/index.tsx', '/index.ts'].map(e => bare + e).find(existsSync);
      if (hit) todo.push(hit);
    }
  }
  const rel = [...seen].map(f => f.slice(root.length + 1).replace(/\\/g, '/'));
  assert.ok(rel.includes('components/line-app.tsx'), rel.join(', '));
  for (const f of ['lib/pallets-linea.ts', 'components/pedane-foglio.tsx', 'components/pedane-magazzino.tsx', 'components/linea-fogli.tsx']) assert.ok(!rel.includes(f), `la Linea carica ${f}`);
  for (const f of rel.filter(x => x.startsWith('components/'))) assert.doesNotMatch(readFileSync(join(root, f), 'utf8'), /fogli pedana/i, f);
});
