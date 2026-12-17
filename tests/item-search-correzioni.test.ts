/**
 * Correzioni della ricerca scrivendo dopo la revisione del PC del reparto (17/12/2026, PR #75). Solo dati PROVA.
 * - Lotto letto con la pistola nel campo «Articolo»: Invio cerca il lotto in TUTTI gli articoli (nessun articolo scelto
 *   da solo); un codice articolo o un EAN veri scelgono ancora l'articolo.
 * - Niente lookbehind «(?<=» / «(?<!» nel codice che parte con la pagina (Safari dell'iPad prima della 16.4).
 * - Invio a lista aperta non toglie l'articolo già scelto; cancellare l'articolo svuota il lotto messo dalla scelta.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { comboStartIndex, foldSearchText, itemHitText, lotAfterPick, pickOfHit, searchItems, type ItemPick } from '../lib/item-search.ts';

const P = (id: string, code: string, name: string, ean?: string) => ({ id, code, name, ...(ean ? { ean } : {}) });
const products = [
  P('p1', '00123', 'Cornetto PROVA albicocca', '8001234500011'),
  P('p2', '00124', 'Treccia PROVA crema'),
  P('p3', '01230', 'Brioche PROVA vuota', '8001234500028'),
  P('p6', '261299', 'Plumcake PROVA con codice come un lotto'),
];
const L = (id: string, productId: string, code: string, expiry = '2027-12-04') => ({ id, productId, code, expiry });
const lots = [L('l1', 'p1', '261204'), L('l2', 'p2', '261204'), L('l3', 'p3', '261204'), L('l4', 'p1', '261205'), L('l5', 'p3', '251130'), L('l6', 'p2', '261299')];
/** Cosa sceglie Invio (la prima voce dell'elenco) per una lettura nel campo «Articolo». */
const enter = (q: string): ItemPick | undefined => { const h = searchItems({ products, lots }, q).hits[0]; return h && pickOfHit(h); };

test('lettura nel campo «Articolo»: tabella entrata → cosa sceglie Invio', () => {
  const table: [string, ItemPick | undefined, string][] = [
    // Cambiano: il lotto letto cerca tutti gli articoli che lo hanno.
    ['261204', { productId: '', lotCode: '261204' }, 'lotto di 3 articoli: nessun articolo scelto'],
    ['L 261204', { productId: '', lotCode: '261204' }, 'con la «L» davanti'],
    ['251130', { productId: '', lotCode: '251130' }, 'lotto di un solo articolo: cerca lo stesso in tutti (anche nell’archivio)'],
    // Non cambiano.
    ['00123', { productId: 'p1' }, 'codice articolo esatto'],
    ['8001234500028', { productId: 'p3' }, 'EAN esatto'],
    ['cornetto', { productId: 'p1' }, 'descrizione'],
    ['261299', { productId: 'p6' }, 'codice articolo uguale a un lotto: vince l’articolo'],
    ['2612', { productId: 'p6' }, 'inizio di codice articolo prima dell’inizio di lotto'],
    ['26120', { productId: 'p1', lotCode: '261204' }, 'inizio di lotto (non è una lettura intera): come prima'],
    ['zzz', undefined, 'nessun risultato'],
  ];
  for (const [q, want, why] of table) assert.deepEqual(enter(q), want, `«${q}»: ${why}`);
});

test('la voce del lotto in tutti gli articoli: testo, posto in elenco, un articolo per riga sotto', () => {
  const r = searchItems({ products, lots }, '261204');
  assert.deepEqual(r.hits.map(h => h.key), ['L:261204', 'l:p1:261204', 'l:p2:261204', 'l:p3:261204']);
  assert.equal(itemHitText(r.hits[0]), 'L 261204 · tutti gli articoli del lotto (3)');
  // La riga del singolo articolo resta: toccarla sceglie articolo e lotto, come prima.
  assert.deepEqual(pickOfHit(r.hits[1]), { productId: 'p1', lotCode: '261204' });
  // Senza lotti (campo solo articoli) nessuna voce di lotto.
  assert.deepEqual(searchItems({ products }, '261204').hits, []);
});

/** Il foldSearchText di prima (con il lookbehind): oracolo per dire che la regola nuova dà lo stesso risultato. */
function foldBefore(raw: string): string {
  return raw.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(new RegExp('(?<=[\\p{L}\\p{N}])[^\\p{L}\\p{N}\\s]+(?=[\\p{L}\\p{N}])', 'gu'), '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

test('foldSearchText senza lookbehind: stessa tabella di prima e 600 testi a caso (seme fisso) uguali', () => {
  const table = ['A-12', 'a-b-c', '1/2', 'K8171 · Ciambella', 'crema,', ' · ', 'Pàn  di SPAGNA', 'x--y..z', '-a-', 'a- b', 'L 261204', 'è-ò', 'a·b·c·d', '', '12.5kg', 'áb'];
  const out = table.map(foldSearchText);
  assert.deepEqual(out, table.map(foldBefore));
  assert.deepEqual(out.slice(0, 6), ['a12', 'abc', '12', 'k8171 ciambella', 'crema', '']);
  let seed = 20261217;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const chars = ['a', 'B', 'è', '1', '9', '-', '.', '/', '·', ' ', ' ', ',', '!', 'ñ', '́', '_', 'Z'];
  for (let k = 0; k < 600; k++) {
    const s = Array.from({ length: 1 + Math.floor(rnd() * 12) }, () => chars[Math.floor(rnd() * chars.length)]).join('');
    assert.equal(foldSearchText(s), foldBefore(s), `«${s}»`);
  }
});

const LOOKBEHIND = /\(\?<[=!]/;
/** File che entrano nella pagina solo con import() dinamico: il lookbehind lì non ferma l'avvio. */
const DYNAMIC_ONLY = new Set(['lib/label-parse.ts']);

test('nessun lookbehind nel codice della pagina (Safari dell’iPad prima della 16.4)', () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap(n => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p.replace(/\\/g, '/')] : [];
  });
  const files = ['lib', 'components', 'app', 'hooks'].filter(existsSync).flatMap(walk);
  const bad = files.filter(f => !DYNAMIC_ONLY.has(f) && LOOKBEHIND.test(readFileSync(f, 'utf8')));
  assert.deepEqual(bad, []);
  // label-parse arriva solo da label-reader, che si carica con import() dinamico (components/label-camera.tsx).
  const staticReader = files.filter(f => /^\s*import\b[^;]*['"][./]*\/?(lib\/)?label-(reader|parse)['"]/m.test(readFileSync(f, 'utf8')) && f !== 'lib/label-reader.ts');
  assert.deepEqual(staticReader, []);
});

test('pacchetto costruito: nessun lookbehind nei file che partono con la pagina (se la build c’è)', t => {
  const manifestPath = 'dist/client/.vite/manifest.json';
  if (!existsSync(manifestPath)) { t.skip('nessuna build in dist/: lancia npm run build'); return; }
  const m = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, { file: string; src?: string; isEntry?: boolean; imports?: string[] }>;
  // Partono con la pagina: l'ingresso, le pagine (components/*-app.tsx) e quello che importano in modo statico.
  const todo = Object.keys(m).filter(k => m[k].isEntry || /^components\/[^/]+-app\.tsx$/.test(m[k].src ?? ''));
  const seen = new Set<string>();
  while (todo.length) { const k = todo.pop()!; if (seen.has(k) || !m[k]) continue; seen.add(k); todo.push(...(m[k].imports ?? [])); }
  assert.ok(seen.size > 1, 'manifest senza pagine');
  const bad = [...seen].filter(k => LOOKBEHIND.test(readFileSync(join('dist/client', m[k].file), 'utf8'))).map(k => m[k].file);
  assert.deepEqual(bad, []);
});

test('Invio a lista aperta: con un articolo scelto la voce evidenziata è quell’articolo, non «Tutti gli articoli»', () => {
  const hits = searchItems({ products, lots }, '').hits;
  const table: [boolean, string, number, string][] = [
    [true, 'p2', 2, 'scelto 00124: posto 2 (dopo «Tutti gli articoli» e 00123)'],
    [true, '', 0, 'niente scelto: «Tutti gli articoli» (non cambia nulla)'],
    [false, 'p2', 1, 'senza la voce vuota'],
    [false, '', 0, 'niente scelto, senza voce vuota'],
    [true, 'sparito', 0, 'articolo non più in elenco'],
  ];
  for (const [empty, value, want, why] of table) assert.equal(comboStartIndex(hits, empty, value), want, why);
});

test('campo Lotto dopo una scelta nel campo «Articolo»: tabella', () => {
  type Row = [lot: string, fromPick: string, pick: ItemPick, want: { lot: string; fromPick: string }, why: string];
  const table: Row[] = [
    ['', '', { productId: 'p1', lotCode: '261204' }, { lot: '261204', fromPick: '261204' }, 'scelta di un lotto: riempie il Lotto'],
    ['', '', { productId: '', lotCode: '261204' }, { lot: '261204', fromPick: '261204' }, 'lotto in tutti gli articoli'],
    ['261204', '261204', { productId: '', cleared: true }, { lot: '', fromPick: '' }, 'articolo cancellato: via anche il lotto messo dalla scelta'],
    // Non cambiano.
    ['261204', '261204', { productId: '' }, { lot: '261204', fromPick: '261204' }, '«Tutti gli articoli (cerca solo il lotto)»: il lotto resta'],
    ['261204', '', { productId: '', cleared: true }, { lot: '261204', fromPick: '' }, 'lotto scritto a mano: resta'],
    ['261205', '261204', { productId: '', cleared: true }, { lot: '261205', fromPick: '261204' }, 'lotto corretto a mano dopo la scelta: resta'],
    ['261204', '261204', { productId: 'p2' }, { lot: '261204', fromPick: '261204' }, 'scelta di un articolo senza lotto: il lotto resta'],
  ];
  for (const [lot, fromPick, pick, want, why] of table) assert.deepEqual(lotAfterPick(lot, fromPick, pick), want, why);
});
