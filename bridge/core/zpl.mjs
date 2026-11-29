/**
 * Etichette Zebra (decisioni di Teo del 28/11/2026, docs/ETICHETTE-ZEBRA.md): lettura, controllo e composizione
 * dei modelli ZPL estratti da ZebraDesigner. Funzioni pure, senza file system e senza invio.
 *
 * Un file di ZebraDesigner ha due blocchi ^XA…^XZ:
 * - il blocco delle impostazioni, con ^JUS (salva nella memoria della Zebra): NON si invia MAI;
 * - il blocco dell'etichetta, l'unico che il ponte compone e invia, come fa oggi ZebraDesigner.
 * Nel blocco dell'etichetta si sostituiscono soltanto:
 * - il lotto: l'unico campo ^FD di 6 cifre (AAMMGG);
 * - la scadenza: il campo con l'orologio della Zebra (^FC + {d/{m/{Y) diventa un testo fisso gg/mm/aaaa,
 *   e si tolgono ^SL/^SO/^FC che servivano solo all'orologio;
 * - l'IDENT.: il campo sulla stessa riga della scritta «IDENT.».
 * Ogni testo composto viene ricontrollato con l'elenco dei comandi ammessi prima di partire.
 */

/** Comandi ammessi nel blocco dell'etichetta (^ seguito da due lettere; ^A con il carattere del font). */
// Solo i comandi trovati nei 101 modelli veri (verifica del PC del reparto, 28/11/2026) più posizione e riquadri:
// niente ^PR, ^LT, ^LH, ^CF, che cambiano impostazioni della stampante fino allo spegnimento.
export const ALLOWED = Object.freeze(new Set(['XA', 'XZ', 'MM', 'PW', 'LL', 'LS', 'FT', 'FO', 'A', 'FH', 'CI', 'FD', 'FS', 'FP', 'FB', 'BY', 'BE', 'GB', 'PQ', 'SL', 'SO', 'FC']));
/** Comandi che non devono mai partire dal ponte: salvano o cambiano la stampante, o caricano oggetti. */
export const FORBIDDEN = Object.freeze(['JU', 'JS', 'JM', 'JZ', 'DF', 'XF', 'XG', 'IM', 'DG', 'DY', 'CC', 'CT', 'CD', 'HZ', 'ID', 'JB', 'KD', 'KN', 'MT', 'MN', 'NC', 'ND', 'NI', 'NS', 'PO', 'PM', 'SC', 'SD', 'SE', 'SI', 'SZ', 'TO', 'WD']);

/**
 * Nome del file .zpl accettato dal gestionale (stessa regola di ZPL_FILE in lib/domain.ts, controllata da un test):
 * lettere, cifre e pochi segni, niente percorsi, niente «..», niente nomi riservati di Windows (CON, COM1, LPT¹…).
 */
export const ZPL_FILE_NAME = /^(?!(?:CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])\.)[\p{L}\p{N} _().,'&+-]{1,155}\.zpl$/iu;
export function zplFileAccepted(name) { return typeof name === 'string' && ZPL_FILE_NAME.test(name) && !name.includes('..'); }

const BOM = '﻿';
/** Valori ammessi per i campi sostituiti: niente ^, ~, \ o caratteri di controllo. */
export const IDENT_PATTERN = /^(?=.{1,8}$)[A-Za-z0-9À-ÖØ-öø-ÿ.\/-](?:[A-Za-z0-9À-ÖØ-öø-ÿ .\/-]*[A-Za-z0-9À-ÖØ-öø-ÿ.\/-])?$/;
const LOT_PATTERN = /^\d{6}$/;
const EXPIRY_PATTERN = /^\d{2}\/\d{2}\/\d{4}$/;

export class ZplError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const fail = (code, message) => { throw new ZplError(code, message); };

/** Divide il testo in blocchi ^XA…^XZ. Toglie il BOM e i byte di controllo iniziali (es. <DLE> di ZebraDesigner). */
export function splitBlocks(text) {
  const clean = text.replace(BOM, '');
  const blocks = [];
  let at = 0;
  for (;;) {
    const start = clean.indexOf('^XA', at);
    if (start < 0) break;
    const end = clean.indexOf('^XZ', start);
    if (end < 0) fail('blocco-aperto', 'Blocco ^XA senza ^XZ.');
    blocks.push(clean.slice(start, end + 3));
    at = end + 3;
  }
  return blocks;
}

/**
 * Comandi del blocco, in ordine: { cmd, params, at, end }. I dati di ^FD arrivano fino a ^FS
 * (con ^FH i caratteri speciali sono già scritti come \5E e simili, quindi un ^ non compare nei dati).
 */
export function tokenize(block) {
  const out = [];
  let i = 0;
  while (i < block.length) {
    const c = block[i];
    if (c !== '^' && c !== '~') { if (!/\s/.test(c)) fail('testo-fuori-campo', `Testo fuori da un comando alla posizione ${i}.`); i++; continue; }
    const name = block.slice(i + 1, i + 3).toUpperCase();
    const isFont = c === '^' && name[0] === 'A' && name !== 'AA' && !/^A@/.test(name) ? true : false;
    const cmd = c === '~' ? '~' + name : isFont ? 'A' : name;
    const paramsFrom = isFont ? i + 2 : i + 3;
    let end;
    if (cmd === 'FD' || cmd === 'FV') {
      const m = /\^FS/i.exec(block.slice(paramsFrom));
      if (!m) fail('campo-aperto', 'Campo ^FD senza ^FS.');
      end = paramsFrom + m.index;
    } else {
      end = paramsFrom;
      while (end < block.length && block[end] !== '^' && block[end] !== '~') end++;
    }
    // Gli a capo tra un comando e l'altro (CRLF di ZebraDesigner) non fanno parte dei parametri.
    out.push({ cmd, params: cmd === 'FD' || cmd === 'FV' ? block.slice(paramsFrom, end) : block.slice(paramsFrom, end).replace(/\s+$/, ''), at: i, end });
    i = end;
  }
  return out;
}

/** Controlla un blocco da inviare: solo comandi ammessi, inizio ^XA e fine ^XZ. */
export function checkBlock(block) {
  const tokens = tokenize(block);
  if (tokens[0]?.cmd !== 'XA' || tokens.at(-1)?.cmd !== 'XZ') fail('forma', 'Il blocco deve iniziare con ^XA e finire con ^XZ.');
  tokens.forEach((t, i) => {
    if ((t.cmd === 'XA' && i !== 0) || (t.cmd === 'XZ' && i !== tokens.length - 1)) fail('forma', '^XA o ^XZ in mezzo al blocco: più etichette in un invio.');
    // Nei dati di un campo ^ e ~ sarebbero comandi per la Zebra: ZebraDesigner li scrive sempre come \5E e \7E.
    if ((t.cmd === 'FD' || t.cmd === 'FV') && /[\^~]/.test(t.params)) fail('comando-nascosto', 'Carattere ^ o ~ dentro il testo di un campo.');
    if (t.cmd === 'FH' && t.params !== '' && t.params !== '\\') fail('formato', `Indicatore di ^FH diverso da \\: ${t.params}.`);
    if (t.cmd === 'CI' && !['27', '28'].includes(t.params.trim())) fail('formato', `Codifica ^CI${t.params} diversa da quelle dei modelli.`);
    if (t.cmd === 'PQ' && !/^1(,0,1,Y)?$/i.test(t.params.trim())) fail('quantita', `Quantità ^PQ${t.params}: l'etichetta deve essere una sola, come oggi.`);
    if (t.cmd.startsWith('~')) fail('comando-vietato', `Comando ${t.cmd} non ammesso nell'etichetta.`);
    if (FORBIDDEN.includes(t.cmd)) fail('comando-vietato', `Comando ^${t.cmd} non ammesso nell'etichetta.`);
    if (!ALLOWED.has(t.cmd)) fail('comando-sconosciuto', `Comando ^${t.cmd} non previsto nei modelli.`);
    if (t.cmd === 'MM' && t.params.trim().toUpperCase() !== 'T') fail('modalita', `Modalità ^MM${t.params} diversa da quella di oggi (^MMT).`);
  });
  if (tokens.filter(t => t.cmd === 'PQ').length !== 1) fail('quantita', 'Serve un solo ^PQ1 nell’etichetta.');
  return tokens;
}

/** Campi di testo del blocco: posizione dell'ultimo ^FT/^FO, dati di ^FD e se usano l'orologio (^FC). */
export function fields(tokens) {
  const list = [];
  let pos = null; let clock = false; let start = null;
  for (const t of tokens) {
    if (t.cmd === 'FT' || t.cmd === 'FO') { const [x, y] = t.params.split(',').map(Number); pos = { x, y }; start = t.at; clock = false; }
    else if (t.cmd === 'FC') clock = true;
    else if (t.cmd === 'FD') list.push({ x: pos?.x ?? null, y: pos?.y ?? null, data: t.params, at: t.at, end: t.end, clock, fieldStart: start });
    else if (t.cmd === 'FS') { pos = null; clock = false; start = null; }
  }
  return list;
}

/**
 * Analizza un file ZPL di ZebraDesigner (testo UTF-8). Restituisce il blocco dell'etichetta e cosa si può sostituire.
 * Non lancia per un modello «strano»: lo riporta in `problems`, così la verifica a secco li conta tutti.
 */
export function analyzeTemplate(text) {
  const problems = [];
  if (text.includes('\uFFFD')) problems.push('Il modello contiene byte non UTF-8: va riestratto da ZebraDesigner.');
  let blocks = [];
  try { blocks = splitBlocks(text); } catch (e) { return { ok: false, problems: [e.message] }; }
  const settings = blocks.filter(b => /\^JU/i.test(b));
  const labels = blocks.filter(b => !/\^JU/i.test(b));
  if (labels.length !== 1) return { ok: false, problems: [`Blocchi dell'etichetta trovati: ${labels.length} (atteso 1).`], settingsBlocks: settings.length };
  const label = labels[0];
  let tokens = [];
  try { tokens = checkBlock(label); } catch (e) { problems.push(e.message); }
  if (!tokens.length) try { tokens = tokenize(label); } catch (e) { problems.push(e.message); }
  const all = fields(tokens);
  const lot = all.filter(f => !f.clock && LOT_PATTERN.test(f.data));
  if (lot.length !== 1) problems.push(`Campi lotto di 6 cifre: ${lot.length} (atteso 1).`);
  const clock = all.filter(f => f.clock);
  // Solo l'orologio secondario con lo spostamento della scadenza, senza altro testo nel campo.
  for (const f of clock) if (!/^\{d\/\{m\/\{Y$/.test(f.data)) problems.push(`Campo con l'orologio diverso dalla scadenza attesa: «${f.data}».`);
  const fixedDate = all.filter(f => !f.clock && /^\d{2}\/\d{2}\/\d{2,4}$/.test(f.data));
  let expiry = null;
  if (clock.length === 1) expiry = { kind: 'orologio', field: clock[0] };
  else if (clock.length === 0 && fixedDate.length === 1) expiry = { kind: 'fissa', field: fixedDate[0] };
  else problems.push(`Scadenza non riconosciuta (orologio: ${clock.length}, date fisse: ${fixedDate.length}).`);
  const identLabel = all.filter(f => /^IDENT\.?:?\s*$/i.test(f.data.trim()));
  let ident = null;
  if (identLabel.length === 1 && identLabel[0].y !== null) {
    const row = all.filter(f => f !== identLabel[0] && f.y !== null && Math.abs(f.y - identLabel[0].y) <= 8 && !f.clock && !LOT_PATTERN.test(f.data));
    if (row.length === 1) ident = row[0]; else problems.push(`Valore IDENT. sulla riga della scritta: ${row.length} campi (atteso 1).`);
  } else {
    // La scritta e il valore possono stare nello stesso campo: «IDENT. 63/1».
    const inline = all.filter(f => /^IDENT\.?:?\s+\S/i.test(f.data.trim()));
    if (inline.length === 1) ident = { ...inline[0], inline: true }; else problems.push(`Scritta IDENT. trovata ${identLabel.length + inline.length} volte (attesa 1).`);
  }
  // Spostamento dell'orologio secondario (^SO2,mesi,giorni,anni,…): la durata che oggi stampa la Zebra. Servono almeno
  // quattro valori interi scritti (un valore vuoto non vale 0): altrimenti la durata non si legge (null).
  const so = tokens.filter(t => t.cmd === 'SO').map(t => String(t.params ?? '').split(',').map(v => v.trim()));
  const soValues = so.length === 1 && so[0].length >= 4 && so[0].slice(0, 4).every(v => /^-?\d{1,4}$/.test(v)) ? so[0].slice(0, 4).map(Number) : null;
  // Ore, minuti e secondi (5°-7° valore), se scritti, devono essere 0: altrimenti la data stampata cambia e la durata non si legge.
  const restZero = so.length === 1 && so[0].slice(4).every(v => v === '' || /^0+$/.test(v));
  const clockOffset = soValues && restZero && soValues[0] === 2 && soValues.every(Number.isSafeInteger)
    ? { months: soValues[1] + 12 * soValues[3], days: soValues[2] } : null;
  return {
    ok: problems.length === 0, problems, settingsBlocks: settings.length, label,
    lot: lot[0] ?? null, expiry, ident, clockOffset,
    bytes: Buffer.byteLength(label, 'utf8'),
    mm: tokens.filter(t => t.cmd === 'MM').map(t => t.params),
  };
}

const replaceAt = (text, from, to, value) => text.slice(0, from) + value + text.slice(to);

/**
 * Compone l'etichetta da inviare: blocco dell'etichetta con lotto, scadenza e IDENT. sostituiti, senza ^SL/^SO/^FC.
 * Lancia ZplError se il modello non è sicuro o i valori non sono nel formato atteso: in quel caso non si stampa.
 */
export function composeLabel(text, { lotText, expiryText, ident }) {
  if (!LOT_PATTERN.test(String(lotText))) fail('valore', 'Lotto non valido per l’etichetta (6 cifre AAMMGG).');
  if (!EXPIRY_PATTERN.test(String(expiryText))) fail('valore', 'Scadenza non valida per l’etichetta (gg/mm/aaaa).');
  if (typeof ident !== 'string' || !IDENT_PATTERN.test(ident)) fail('valore', 'IDENT. non valido per l’etichetta (al massimo 8 tra lettere, cifre, spazio, / . -).');
  const a = analyzeTemplate(text);
  if (!a.ok) fail('modello', 'Modello non utilizzabile: ' + a.problems.join(' '));
  // Sostituzioni dall'ultima alla prima posizione, così gli indici restano validi.
  const edits = [
    { from: a.lot.at + 3, to: a.lot.end, value: lotText },
    a.expiry.kind === 'orologio'
      ? { from: a.expiry.field.at + 3, to: a.expiry.field.end, value: expiryText }
      : { from: a.expiry.field.at + 3, to: a.expiry.field.end, value: expiryText },
    a.ident.inline
      ? { from: a.ident.at + 3, to: a.ident.end, value: a.ident.data.replace(/^(\s*IDENT\.?:?\s+).*$/i, `$1${ident}`) }
      : { from: a.ident.at + 3, to: a.ident.end, value: ident },
  ].sort((x, y) => y.from - x.from);
  let out = a.label;
  for (const e of edits) out = replaceAt(out, e.from, e.to, e.value);
  // L'orologio della Zebra non serve più: la scadenza è un testo fisso deciso dal gestionale.
  out = out.replace(/\^FC[^^~]*/g, '').replace(/\^SL[^^~]*/g, '').replace(/\^SO[^^~]*/g, '');
  const tokens = checkBlock(out);
  const check = fields(tokens);
  if (check.some(f => f.clock)) fail('controllo', 'Dopo la composizione resta un campo con l’orologio.');
  if (!check.some(f => f.data === lotText) || !check.some(f => f.data.includes(expiryText))) fail('controllo', 'Dopo la composizione lotto o scadenza non risultano nell’etichetta.');
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(out)) fail('controllo', 'Caratteri di controllo nell’etichetta composta.');
  return out;
}
