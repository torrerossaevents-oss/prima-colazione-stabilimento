/**
 * Numero del documento con un anno lontano (collaudo del flusso, 15/12/2026; decisione della squadra con «fai tutto»
 * di Teo): con la data del 2026 «31/24» o «31/21» non sono una serie, sono l'anno scritto a due cifre, e si rifiutano
 * come «31/25». Le due cifre dell'anno della data («31/26» nel 2026) restano la serie 26, com'era.
 * Regola: due cifre finali che sono l'anno di uno dei 10 anni prima della data o dell'anno dopo → rifiuto.
 * Tabella dei casi (entrata → uscita) e prova a caso con seme fisso 20261215 (360 casi) contro la regola scritta qui.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { State } from '../lib/domain.ts';
import { act, base, dispatch, lastOrder, newOrder, NOW, order, prepare, send } from './helpers/carichi-prova.ts';

/** Ordine pronto e passato a TeamSystem, in attesa del numero. */
function ready(): { s: State; ref: string; a: string } {
  let s = base();
  s = newOrder(s, '8101', [['261204', 10]]);
  const a = lastOrder(s);
  s = prepare(s, a);
  s = send(s, [a]);
  return { s, ref: order(s, a).ts!.ref, a };
}
const R = ready();

/** Esito di «Salva il numero» con quel numero e quella data (oggi = la data, se è dopo NOW): numero salvato o messaggio. */
function outcome(number: string, day: string): string {
  const now = day > NOW.slice(0, 10) ? `${day}T18:00:00.000Z` : NOW;
  try {
    const s = act(R.s, { type: 'ts.issue', entries: [{ ref: R.ref, number, date: day }], source: 'mano' }, now);
    return `salvato ${order(s, R.a).ts!.number}`;
  } catch (e) {
    return (e as Error).message;
  }
}
const four = (raw: string, y: string, d: string) => `«${raw}» ha l’anno ${y}, ma la data del documento è del ${d}: controlla numero e data.`;
const two = (raw: string, yy: string, d: string) => `«${raw}»: «${yy}» sembra l’anno 20${yy}, ma la data del documento è del ${d}: controlla numero e data.`;

test('anno lontano: tabella dei casi, entrata → uscita (anche quelli che non cambiano)', () => {
  const D26 = '2026-12-10'; const J27 = '2027-01-08';
  const table: [string, string, string][] = [
    // Cambiano: con la data del 2026 le due cifre di un anno lontano sono l'anno, non una serie.
    ['31/24', D26, two('31/24', '24', '2026')],
    ['31/21', D26, two('31/21', '21', '2026')],
    ['31/16', D26, two('31/16', '16', '2026')],
    ['31 / 24', D26, two('31 / 24', '24', '2026')],
    // Non cambiano.
    ['31/25', D26, two('31/25', '25', '2026')],
    ['31/27', D26, two('31/27', '27', '2026')],
    ['31/26', D26, 'salvato 31/26'],
    ['31 / 2026', D26, 'salvato 31'],
    ['31/2026', D26, 'salvato 31'],
    ['31/2024', D26, four('31/2024', '2024', '2026')],
    ['31/2025', D26, four('31/2025', '2025', '2026')],
    ['31', D26, 'salvato 31'],
    ['0031', D26, 'salvato 31'],
    ['31/A', D26, 'salvato 31/A'],
    ['31/A1', D26, 'salvato 31/A1'],
    ['31/15', D26, 'salvato 31/15'],
    ['31/28', D26, 'salvato 31/28'],
    ['31/1', D26, 'salvato 31/1'],
    ['31/02', D26, 'salvato 31/02'],
    // Gennaio 2027: «31/26» è l'anno prima (come oggi), «31/27» la serie 27, «31/24» ora rifiutato.
    ['31/26', J27, two('31/26', '26', '2027')],
    ['31/27', J27, 'salvato 31/27'],
    ['31/24', J27, two('31/24', '24', '2027')],
    ['31/2026', J27, four('31/2026', '2026', '2027')],
  ];
  for (const [raw, day, want] of table) assert.equal(outcome(raw, day), want, `${raw} con data ${day}`);
});

test('anno lontano: «Correggi documento» rifiuta «31/24» con la data del 2026, come «Salva il numero»', () => {
  let s = act(R.s, { type: 'ts.issue', entries: [{ ref: R.ref, number: '128', date: '2026-12-10' }], source: 'mano' });
  s = dispatch(s, R.a);
  assert.throws(
    () => act(s, { type: 'order.docFix', orderId: R.a, n: 1, doc: { kind: 'DDT', number: '31/24', date: '2026-12-10' }, reason: 'Prova', responsible: 'Ufficio PROVA' }),
    (e: Error) => e.message === two('31/24', '24', '2026'),
  );
});

/** Generatore a seme fisso (mulberry32), senza librerie. */
function rng(seed: number) {
  let t = seed >>> 0;
  return () => { t = (t + 0x6d2b79f5) >>> 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
}
/** La regola scritta in chiaro, indipendente dal codice. */
function expected(raw: string, day: string): string {
  const s = raw.replace(/\s+/g, ''); const y = Number(day.slice(0, 4));
  const m4 = /\/(\d{4})$/.exec(s);
  if (m4 && Number(m4[1]) !== y) return four(raw.trim(), m4[1], String(y));
  const m2 = /^\d+\/(\d{2})$/.exec(s);
  if (m2) { const v = 2000 + Number(m2[1]); if (v !== y && v >= y - 10 && v <= y + 1) return two(raw.trim(), m2[1], String(y)); }
  return 'salvato';
}

test('anno lontano: prova a caso con seme 20261215, 360 casi contro la regola', () => {
  const r = rng(20261215); const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const days = ['2026-11-20', '2026-12-01', '2026-12-10', '2027-01-02', '2027-01-08'];
  const counts = { rifiutati: 0, salvati: 0 };
  for (let i = 0; i < 360; i++) {
    const n = String(1 + Math.floor(r() * 999)); const day = pick(days); const sp = pick(['', ' ']);
    const kind = Math.floor(r() * 5);
    const raw = kind === 0 ? `${n}${sp}/${sp}${String(Math.floor(r() * 100)).padStart(2, '0')}`
      : kind === 1 ? `${n}${sp}/${sp}${2014 + Math.floor(r() * 16)}`
        : kind === 2 ? `${n}/${pick(['A', 'B', 'X1', '7', 'BIS'])}`
          : kind === 3 ? n
            : `${n}/${String(10 + Math.floor(r() * 25))}`;
    const got = outcome(raw, day); const want = expected(raw, day);
    if (want === 'salvato') { assert.match(got, /^salvato /, `${raw} con data ${day}: ${got}`); counts.salvati++; }
    else { assert.equal(got, want, `${raw} con data ${day}`); counts.rifiutati++; }
  }
  assert.ok(counts.rifiutati > 60 && counts.salvati > 60, JSON.stringify(counts));
});

test('anno lontano con «n.», «nr», «N°» davanti: stesso controllo del numero senza (revisione del reparto del 17/12/2026)', () => {
  const D26 = '2026-12-10';
  const table: [string, string, string][] = [
    // Cambiano: prima «n. 31/24» passava come serie 24, perché il controllo guardava il testo grezzo.
    ['n. 31/24', D26, two('n. 31/24', '24', '2026')],
    ['nr 31/21', D26, two('nr 31/21', '21', '2026')],
    ['N° 31/25', D26, two('N° 31/25', '25', '2026')],
    ['n.31/27', D26, two('n.31/27', '27', '2026')],
    // Non cambiano.
    ['n. 31/26', D26, 'salvato 31/26'],
    ['n. 31', D26, 'salvato 31'],
    ['n. 31/2025', D26, four('n. 31/2025', '2025', '2026')],
    ['31/24', D26, two('31/24', '24', '2026')],
    ['n. 31/15', D26, 'salvato 31/15'],
  ];
  for (const [raw, day, want] of table) assert.equal(outcome(raw, day), want, `${raw} con ${day}`);
});
