/**
 * P3a · Code128-B in SVG (lib/barcode128.ts). Il disegno viene reso in immagine con sharp e letto con @zxing/library
 * (tutti e due già fra le dipendenze): un lettore indipendente dal nostro codice ritrova il testo. Casi fissi
 * (pedana P2612150001, posto LA03, codice del Foglio di carico) più una prova a caso a seme fisso 20261215 su 300 codici.
 * Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
// @zxing/library è un modulo CommonJS: Node 22 non ne vede le esportazioni con nome, quindi si importa intero.
import zxing from '@zxing/library';
const { BarcodeFormat, BinaryBitmap, Code128Reader, DecodeHintType, HybridBinarizer, RGBLuminanceSource } = zxing;
import { CODE128_QUIET, code128Check, code128Modules, code128Svg, code128WidthMm, CODE128_MODULE_MM } from '../lib/barcode128.ts';
import { sheetCodeOf } from '../lib/domain.ts';

/** Rende l'SVG a `dpi` punti per pollice (come una stampante d'ufficio) e lo legge con zxing. */
async function decode(svg: string, dpi = 300, keep = 1): Promise<string> {
  const img = sharp(Buffer.from(svg), { density: dpi }).flatten({ background: '#ffffff' });
  const meta = await sharp(Buffer.from(svg), { density: dpi }).metadata();
  const cut = keep < 1 ? img.extract({ left: 0, top: 0, width: Math.round(meta.width! * keep), height: meta.height! }) : img;
  const { data, info } = await cut.greyscale().raw().toBuffer({ resolveWithObject: true });
  const lum = new Uint8ClampedArray(info.width * info.height);
  for (let i = 0; i < lum.length; i++) lum[i] = data[i * info.channels];
  const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(lum, info.width, info.height)));
  const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]]]);
  return new Code128Reader().decode(bitmap, hints).getText();
}

/** Larghezze delle barre e degli spazi lette dall'SVG (in moduli), per controllare la forma senza zxing. */
function barsOf(svg: string): { x: number; w: number }[] {
  return [...svg.matchAll(/<rect x="([\d.]+)" y="0" width="([\d.]+)"/g)].map((m) => ({ x: Number(m[1]), w: Number(m[2]) }));
}

/** Generatore a seme fisso (mulberry32): stessi codici a ogni giro. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Codice del Foglio di carico: oggi è il codice di 4 caratteri stampato come «FOGLIO …» (orderSheetCode, pick-sheet.tsx);
// la forma esatta letta dalla pistola la fissa P6. Qui si provano il codice nudo e la forma con «F» davanti.
const SHEET_CODE = sheetCodeOf('ordine-PROVA-0001', 1, [{ lotId: 'lotto-PROVA-261201', quantity: 54 }, { lotId: 'lotto-PROVA-261203', quantity: 20 }]);

test('ritrova la pedana P2612150001, il posto LA03 e il codice del Foglio di carico', async () => {
  assert.match(SHEET_CODE, /^[2-9A-Z]{4}$/);
  for (const text of ['P2612150001', 'LA03', SHEET_CODE, `F${SHEET_CODE}`]) assert.equal(await decode(code128Svg(text)), text, text);
});

test('lettura tagliata: un codice a metà non dà mai un testo sbagliato', async () => {
  for (const text of ['P2612150001', 'LA03', `F${SHEET_CODE}`]) {
    for (const keep of [0.4, 0.6, 0.8]) {
      let got: string | null = null;
      try { got = await decode(code128Svg(text), 300, keep); } catch { /* non letto: giusto */ }
      assert.equal(got, null, `${text} tagliato al ${keep * 100} % letto come ${JSON.stringify(got)}`);
    }
  }
});

test('cifra di controllo modulo 103 calcolata a mano', () => {
  // Start B 104 + P(48)×1 + J(42)×2 + J(42)×3 + 1(17)×4 + 2(18)×5 + 3(19)×6 + C(35)×7 = 879 → 879 mod 103 = 55
  assert.equal(code128Check('PJJ123C'), 55);
  // zxing rifiuta un codice con la cifra di controllo sbagliata: le letture qui sotto la verificano in modo indipendente
  // Start B (104) + 1×«A»(33) = 137 → 137 mod 103 = 34
  assert.equal(code128Check('A'), 34);
});

test('zona bianca di 10 moduli per lato e larghezza giusta', () => {
  const text = 'P2612150001';
  const modules = code128Modules(text);
  // start 11 + 11 per carattere + controllo 11 + stop 13
  assert.equal(modules, 11 + 11 * text.length + 11 + 13);
  assert.equal(CODE128_QUIET, 10);
  const svg = code128Svg(text);
  const bars = barsOf(svg);
  assert.equal(bars[0].x, CODE128_QUIET, 'prima barra dopo 10 moduli bianchi');
  const last = bars.at(-1)!;
  assert.equal(last.x + last.w, CODE128_QUIET + modules, 'ultima barra seguita da 10 moduli bianchi');
  assert.match(svg, new RegExp(`viewBox="0 0 ${modules + 2 * CODE128_QUIET} `));
  assert.equal(code128WidthMm(text), (modules + 2 * CODE128_QUIET) * CODE128_MODULE_MM);
});

test('misura di stampa: modulo 0,5 mm, P2612150001 sta in metà A4 (A5, 148 mm) con 10 mm di margine per lato', () => {
  assert.equal(CODE128_MODULE_MM, 0.5);
  assert.ok(code128WidthMm('P2612150001') <= 128, String(code128WidthMm('P2612150001')));
  const svg = code128Svg('P2612150001');
  assert.match(svg, /width="88mm"/);
  assert.match(svg, /height="\d+(\.\d+)?mm"/);
});

test('rifiuta testo vuoto, accenti, caratteri di controllo e testi troppo lunghi', () => {
  for (const bad of ['', 'LOTTO·1', 'città', 'A\nB', 'A\tB', 'x'.repeat(41)]) assert.throws(() => code128Svg(bad), /Code128/, JSON.stringify(bad));
});

test('nessun testo del chiamante entra nell\'SVG come markup', () => {
  const svg = code128Svg('<a&"\'>');
  assert.doesNotMatch(svg, /<a&/);
  assert.match(svg, /^<svg [^>]*>(<rect [^>]*\/>)+<\/svg>$/);
});

test('prova a caso, seme 20261215: 300 codici Code128-B letti da zxing a 300 e a 200 dpi', async () => {
  const r = rng(20261215);
  const pick = (s: string) => s[Math.floor(r() * s.length)];
  const DIGITS = '0123456789';
  const ALL = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');
  const failed: string[] = [];
  for (let k = 0; k < 300; k++) {
    let text: string;
    const kind = k % 4;
    if (kind === 0) text = `P26${pick('01')}${pick('012')}${pick('0123')}${pick(DIGITS)}${Array.from({ length: 4 }, () => pick(DIGITS)).join('')}`;
    else if (kind === 1) text = `L${pick('ABCDEFGH')}${pick('0123')}${pick(DIGITS)}`;
    else if (kind === 2) text = `F${sheetCodeOf(`ordine-PROVA-${k}`, 1 + Math.floor(r() * 3), [{ lotId: `lotto-PROVA-${k}`, quantity: 1 + Math.floor(r() * 72) }])}`;
    else {
      // qualsiasi carattere stampabile, ma senza spazi in testa e in coda (una pistola li perderebbe)
      const n = 1 + Math.floor(r() * 24);
      text = Array.from({ length: n }, () => pick(ALL)).join('');
      if (text.trim() !== text) text = `X${text.trim()}X`;
    }
    const svg = code128Svg(text, { heightMm: 8 }); // barre basse: stessa larghezza, prova più svelta
    const dpi = k % 2 ? 300 : 200;
    try { const got = await decode(svg, dpi); if (got !== text) failed.push(`${JSON.stringify(text)} → ${JSON.stringify(got)} @${dpi}`); }
    catch (e) { failed.push(`${JSON.stringify(text)} non letto @${dpi}: ${(e as Error).name}`); }
  }
  assert.deepEqual(failed, []);
});
