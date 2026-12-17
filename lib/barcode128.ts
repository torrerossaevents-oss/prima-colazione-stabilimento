/**
 * Code128-B in SVG, scritto qui senza librerie (P3a, architetto.md v3.1 «Stampa in ufficio (P3)»).
 * Serve ai fogli stampati dall'ufficio su carta normale (Foglio pedana A5, foglio PEDANA NUOVA, cartelli dei posti,
 * Foglio di carico) e letti in cella dalla pistola collegata all'iPad.
 *
 * - Set B: caratteri stampabili ASCII da spazio (32) a «~» (126). Niente accenti né caratteri di controllo.
 * - Cifra di controllo modulo 103: (104 + Σ posizione × valore) mod 103.
 * - Zona bianca di 10 moduli per lato, sfondo bianco compreso nel disegno.
 * - Misura: 1 modulo = 0,5 mm (CODE128_MODULE_MM), altezza 32 mm. Il disegno ha la misura vera in mm, così la stampa
 *   dal browser (scala 100 %) esce come previsto. Prova: tests/barcode128.test.ts (letto con @zxing/library).
 *
 * Funzione pura: stesso testo → stesso SVG. Il testo leggibile sotto il codice lo scrive chi stampa il foglio.
 */

/** Larghezze barra/spazio dei valori 0-105 (6 elementi da 11 moduli) e dello Stop (106, 7 elementi da 13 moduli). */
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
] as const;
const START_B = 104;
const STOP = 106;

/** Moduli bianchi a sinistra e a destra del codice. */
export const CODE128_QUIET = 10;
/** Larghezza di un modulo in stampa (mm). Vedi «Misura minima» in fondo al file. */
export const CODE128_MODULE_MM = 0.5;
/** Altezza delle barre in stampa (mm). */
export const CODE128_HEIGHT_MM = 32;
/** Testo più lungo accettato (a 0,5 mm: 40 caratteri = 247,5 mm; chi stampa controlla con code128WidthMm). */
export const CODE128_MAX_LENGTH = 40;

function values(text: string): number[] {
  if (typeof text !== 'string' || text.length === 0) throw new Error('Code128: testo vuoto.');
  if (text.length > CODE128_MAX_LENGTH) throw new Error(`Code128: al massimo ${CODE128_MAX_LENGTH} caratteri.`);
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 32 || c > 126) throw new Error(`Code128: carattere non ammesso in posizione ${i + 1} (solo lettere, cifre e segni senza accenti).`);
    out.push(c - 32);
  }
  return out;
}

/** Cifra di controllo modulo 103 del set B. */
export function code128Check(text: string): number {
  return values(text).reduce((sum, v, i) => sum + v * (i + 1), START_B) % 103;
}

/** Valori dei simboli in ordine: Start B, dati, controllo, Stop. */
function symbols(text: string): number[] {
  const data = values(text);
  const check = data.reduce((sum, v, i) => sum + v * (i + 1), START_B) % 103;
  return [START_B, ...data, check, STOP];
}

/** Moduli occupati dal codice, senza le zone bianche. */
export function code128Modules(text: string): number {
  return 11 * (values(text).length + 2) + 13;
}

/** Larghezza in stampa (mm), zone bianche comprese. */
export function code128WidthMm(text: string, moduleMm = CODE128_MODULE_MM): number {
  return (code128Modules(text) + 2 * CODE128_QUIET) * moduleMm;
}

const num = (n: number) => String(Number(n.toFixed(3)));

/**
 * SVG del codice: unità del viewBox = 1 modulo; larghezza e altezza in mm per la stampa.
 * Il testo del chiamante non entra nell'SVG (solo rettangoli), quindi non serve sanificarlo.
 */
export function code128Svg(text: string, opts: { moduleMm?: number; heightMm?: number } = {}): string {
  const moduleMm = opts.moduleMm ?? CODE128_MODULE_MM;
  const heightMm = opts.heightMm ?? CODE128_HEIGHT_MM;
  if (!Number.isFinite(moduleMm) || moduleMm < 0.19 || moduleMm > 2) throw new Error('Code128: modulo fra 0,19 e 2 mm.');
  if (!Number.isFinite(heightMm) || heightMm < 5 || heightMm > 100) throw new Error('Code128: altezza fra 5 e 100 mm.');
  const total = code128Modules(text) + 2 * CODE128_QUIET;
  const h = heightMm / moduleMm;
  let x = CODE128_QUIET;
  const bars: string[] = [];
  for (const s of symbols(text)) {
    const p = PATTERNS[s];
    for (let k = 0; k < p.length; k++) {
      const w = p.charCodeAt(k) - 48;
      if (k % 2 === 0) bars.push(`<rect x="${x}" y="0" width="${w}" height="${num(h)}"/>`);
      x += w;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${num(total * moduleMm)}mm" height="${num(heightMm)}mm" viewBox="0 0 ${total} ${num(h)}" shape-rendering="crispEdges" aria-hidden="true">`
    + `<rect width="${total}" height="${num(h)}" fill="#fff"/>`
    + bars.join('')
    + '</svg>';
}

/*
 * Misura minima (controllata il 15/12/2026, tests/barcode128.test.ts):
 * - Modulo 0,5 mm: vicino al minimo GS1 per i codici logistici letti in magazzino (GS1-128 sulle etichette pedana,
 *   X da 0,495 a 1,016 mm: GS1 General Specifications, tabella dei simboli per la logistica; valore ricordato, da
 *   verificare sul testo). Ipotesi da provare con la pistola vera (prova M1): una pistola da magazzino legge anche
 *   moduli più stretti da vicino; a 0,5 mm c'è margine per la lettura a guanti e con carta piegata o brinata.
 * - Stampante laser d'ufficio a 600 dpi: 0,5 mm = 11,8 punti per modulo; la prova legge i codici anche resi a 200 dpi
 *   (circa 3,9 punti per modulo).
 * - P2612150001 a 0,5 mm = 88 mm con le zone bianche: sta in un A5 (148 mm) anche in verticale, con margini.
 * - In stampa il browser deve tenere la scala al 100 % (niente «Adatta alla pagina»).
 */
