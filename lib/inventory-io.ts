/**
 * Inventario iniziale da Excel o CSV (richiesta del PC reparto con l'ok di Teo, 01/12/2026).
 * Qui si legge soltanto il file: ogni controllo sui dati (articolo, lotto, scadenza, quantità, area, doppioni) è in
 * planInventoryImport di lib/domain.ts, uguale per l'anteprima e per il server. Stessi limiti e messaggi del catalogo.
 */
import type { CellValue, Worksheet } from 'exceljs';
import { checkXlsxArchive, csvTable, decodeCsv, downloadBytes, isEmpty, MAX_FILE_BYTES, newWorkbook, simpleExcelValue, XLSX_TYPE } from './catalog-io.ts';
import { INVENTORY_MAX_ROWS, todayRome, type InventoryField, type InventoryRowInput, type Product } from './domain.ts';

export type InventoryFile = { rows: InventoryRowInput[]; warnings: string[] };
type Field = 'code' | 'lot' | 'expiry' | 'quantity' | 'area' | 'note';
const MAX_SHEET_ROWS = 1000;
const MAX_COLUMNS = 60;
const HEADER_SCAN_ROWS = 20;
export const inventoryHeaders: { field: Field; title: string; width: number }[] = [
  { field: 'code', title: 'Codice articolo', width: 18 },
  { field: 'lot', title: 'Lotto', width: 16 },
  { field: 'expiry', title: 'Scadenza (gg/mm/aaaa)', width: 22 },
  { field: 'quantity', title: 'Quantità', width: 12 },
  { field: 'area', title: 'Area', width: 18 },
  { field: 'note', title: 'Note', width: 40 },
];
const aliases: Record<string, Field> = {
  codicearticolo: 'code', codarticolo: 'code', codice: 'code', cod: 'code', code: 'code',
  lotto: 'lot', codicelotto: 'lot', lot: 'lot',
  scadenza: 'expiry', scadenzaggmmaaaa: 'expiry', datascadenza: 'expiry', expiry: 'expiry',
  quantita: 'quantity', quantitacrt: 'quantity', qta: 'quantity', cartoni: 'quantity', quantity: 'quantity',
  area: 'area', ubicazione: 'area',
  note: 'note', nota: 'note',
};
const required: Field[] = ['code', 'lot', 'expiry', 'quantity'];
const titleOf = (field: Field) => inventoryHeaders.find(h => h.field === field)!.title;
function normalizedHeader(value: unknown): string {
  return typeof value === 'string' ? value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '') : '';
}
type Mapping = Partial<Record<Field, number>>;
/** Tutta la riga d'intestazione: anche le colonne ripetute e quelle che non si riconoscono. */
function mapHeader(row: unknown[]): { mapping: Mapping; repeated: Field[]; unknown: string[] } {
  const mapping: Mapping = {}; const repeated: Field[] = []; const unknown: string[] = [];
  for (let column = 0; column < row.length; column++) {
    const key = normalizedHeader(row[column]);
    const field = Object.hasOwn(aliases, key) ? aliases[key] : undefined;
    if (!field) { if (!isEmpty(row[column]) && typeof row[column] === 'string') unknown.push(`«${String(row[column]).trim()}»`); continue; }
    if (mapping[field] !== undefined) { if (!repeated.includes(field)) repeated.push(field); continue; }
    mapping[field] = column;
  }
  return { mapping, repeated, unknown };
}
function locateHeader(rows: unknown[][]): { index: number; mapping: Mapping; unknown: string[] } | null {
  for (let index = 0; index < Math.min(rows.length, HEADER_SCAN_ROWS); index++) {
    const { mapping, repeated, unknown } = mapHeader(rows[index] ?? []);
    if (required.every(field => mapping[field] !== undefined)) {
      if (repeated.length) throw new Error(`${repeated.length === 1 ? 'La colonna' : 'Le colonne'} ${repeated.map(titleOf).join(', ')} ${repeated.length === 1 ? 'compare' : 'compaiono'} più volte nell’intestazione: lasciane una sola.`);
      return { index, mapping, unknown };
    }
  }
  return null;
}
const pad = (n: number) => String(n).padStart(2, '0');
const dayText = (value: Date) => `${pad(value.getUTCDate())}/${pad(value.getUTCMonth() + 1)}/${value.getUTCFullYear()}`;
/** Scadenza scritta: gg/mm/aaaa (anche con - o .), oppure AAAA-MM-GG. Se non è una data vera si passa il testo così com'è. */
export function inventoryDay(value: unknown): string {
  if (value instanceof Date && Number.isFinite(value.getTime())) return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
  if (isEmpty(value)) return '';
  const text = String(value).trim();
  const it = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const [y, m, d] = it ? [Number(it[3]), Number(it[2]), Number(it[1])] : iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : [NaN, NaN, NaN];
  const date = new Date(Date.UTC(y, m - 1, d));
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return text;
  return `${y}-${pad(m)}-${pad(d)}`;
}
/** Che cosa c'è in una cella che non è un valore semplice (per il messaggio della riga). */
export function oddCell(value: unknown): string {
  if (value === FORMULA_WITHOUT_VALUE) return 'la formula non ha un valore salvato utilizzabile: apri il file in Excel, ricalcola e salva, oppure incolla i valori';
  if (value instanceof Date) return 'la cella è una data: scrivi il valore come testo';
  if (value && typeof value === 'object' && 'error' in value) return `la cella contiene un errore di Excel (${String((value as { error: unknown }).error)}): correggila`;
  if (value && typeof value === 'object' && ('hyperlink' in value || 'text' in value)) return 'la cella è un collegamento: scrivi il valore come testo semplice';
  return 'usa un valore semplice (testo o numero)';
}

/**
 * Righe del foglio (array di celle) → righe dell'inventario. Errori di forma del file (intestazioni, limiti): eccezione.
 * Una cella sbagliata (data, collegamento, errore, formula senza valore) è un errore di quella riga, nell'anteprima.
 */
export function parseInventoryRows(table: unknown[][]): InventoryFile {
  if (table.length > MAX_SHEET_ROWS) throw new Error(`Il foglio ha ${table.length} righe: il limite è ${MAX_SHEET_ROWS} righe (intestazione compresa) e ${INVENTORY_MAX_ROWS} righe di inventario.`);
  const header = locateHeader(table);
  if (!header) throw new Error(`Intestazioni mancanti: servono ${required.map(titleOf).join(', ')} nella stessa riga, entro le prime ${HEADER_SCAN_ROWS}. Usa il modello dell’inventario.`);
  const warnings: string[] = [];
  if (header.unknown.length) warnings.push(`Colonne non riconosciute e ignorate: ${header.unknown.join(', ')}.`);
  if (header.mapping.area === undefined) warnings.push('Manca la colonna Area: tutte le righe vanno nell’area di produzione scelta in Configurazione.');
  const rows: InventoryRowInput[] = [];
  let numericCodes = 0, numericLots = 0;
  for (let index = header.index + 1; index < table.length; index++) {
    const cells = table[index] ?? [];
    if (!cells.some(value => value === FORMULA_WITHOUT_VALUE || !isEmpty(value))) continue;
    const number = index + 1;
    const issues: { field: InventoryField; text: string }[] = [];
    const raw = (field: Field) => header.mapping[field] === undefined ? undefined : cells[header.mapping[field]!];
    const label = (field: Field) => titleOf(field).replace(/ \(.*\)$/, '');
    const odd = (field: Field, value: unknown) => { issues.push({ field, text: `${label(field)}: ${oddCell(value)}.` }); return ''; };
    /** Testo semplice; un numero diventa testo (con l'avviso sugli zeri iniziali); il resto è un errore della riga. */
    const plain = (field: Field): string => {
      const value = raw(field);
      if (isEmpty(value)) return '';
      if (typeof value === 'string') return value.trim();
      if (typeof value === 'number' && Number.isFinite(value)) return String(value);
      if (field === 'note' && value instanceof Date && Number.isFinite(value.getTime())) return dayText(value);
      return odd(field, value);
    };
    const code = raw('code'), lot = raw('lot');
    if (typeof code === 'number') numericCodes++;
    if (typeof lot === 'number') numericLots++;
    const expiryRaw = raw('expiry');
    const expiry = expiryRaw === undefined || isEmpty(expiryRaw) || expiryRaw instanceof Date || typeof expiryRaw === 'string' || typeof expiryRaw === 'number' ? inventoryDay(expiryRaw) : odd('expiry', expiryRaw);
    const quantityRaw = raw('quantity');
    const quantity: number | string = typeof quantityRaw === 'number' ? quantityRaw : isEmpty(quantityRaw) ? '' : typeof quantityRaw === 'string' ? (/^\d{1,10}$/.test(quantityRaw.trim()) ? Number(quantityRaw.trim()) : quantityRaw.trim()) : odd('quantity', quantityRaw);
    const row: InventoryRowInput = { row: number, code: plain('code').toUpperCase(), lot: plain('lot'), expiry, quantity, area: plain('area'), note: plain('note') };
    if (issues.length) row.issues = issues;
    rows.push(row);
  }
  if (!rows.length) throw new Error('Il file non contiene righe di inventario. Compila almeno una riga del modello, dalla riga 2.');
  if (rows.length > INVENTORY_MAX_ROWS) throw new Error(`Il file contiene ${rows.length} righe: al massimo ${INVENTORY_MAX_ROWS} righe per file. Dividilo in più file.`);
  if (numericCodes) warnings.push(`${numericCodes} ${numericCodes === 1 ? 'codice articolo scritto' : 'codici articolo scritti'} come numero: controlla gli zeri iniziali (008 diventa 8). Nel modello la colonna è già Testo.`);
  if (numericLots) warnings.push(`${numericLots} ${numericLots === 1 ? 'lotto scritto' : 'lotti scritti'} come numero: controlla gli zeri iniziali. Nel modello la colonna è già Testo.`);
  return { rows, warnings };
}

export function parseInventoryCsv(input: string): InventoryFile {
  if (new TextEncoder().encode(input).byteLength > MAX_FILE_BYTES) throw new Error('Il file supera il limite di 5 MB.');
  return parseInventoryRows(csvTable(input, {
    columns: row => `Il CSV, alla riga ${row}, supera ${MAX_COLUMNS} colonne: il limite è ${MAX_COLUMNS}. Elimina le colonne estranee all’inventario.`,
    rows: () => `Il CSV supera ${MAX_SHEET_ROWS} righe: il limite è ${MAX_SHEET_ROWS} righe e ${INVENTORY_MAX_ROWS} righe di inventario.`,
  }));
}
/** Cella con formula senza un valore salvato utilizzabile: la riga lo dice, la formula non si esegue mai. */
export const FORMULA_WITHOUT_VALUE = Symbol('formula senza valore');
function isFormulaCell(value: unknown): value is { result?: unknown } { return !!value && typeof value === 'object' && ('formula' in value || 'sharedFormula' in value); }
/** Valore di una cella: per una formula il risultato salvato (data, numero o testo), mai la formula. */
function cellValue(value: CellValue): unknown {
  if (isFormulaCell(value)) {
    const result = value.result;
    if (result instanceof Date || typeof result === 'number' || typeof result === 'string') return result;
    return FORMULA_WITHOUT_VALUE;
  }
  return simpleExcelValue(value);
}
export function sheetTable(sheet: Worksheet, maxRows = MAX_SHEET_ROWS, maxColumns = MAX_COLUMNS): { table: unknown[][]; formulas: number } {
  let lastRow = 0, lastColumn = 0;
  sheet.eachRow((row, rowNumber) => row.eachCell((cell, column) => { if (isFormulaCell(cell.value) || !isEmpty(simpleExcelValue(cell.value as CellValue))) { lastRow = rowNumber; lastColumn = Math.max(lastColumn, column); } }));
  if (lastRow > maxRows) throw new Error(`Il foglio «${sheet.name}» ha ${lastRow} righe: il limite è ${maxRows}.`);
  if (lastColumn > maxColumns) throw new Error(`Il foglio «${sheet.name}» ha ${lastColumn} colonne: il limite è ${maxColumns}.`);
  const rows: unknown[][] = [];
  let formulas = 0;
  for (let r = 1; r <= lastRow; r++) {
    const row: unknown[] = [];
    for (let c = 1; c <= lastColumn; c++) { const raw = sheet.getCell(r, c).value; const value = cellValue(raw); if (isFormulaCell(raw) && value !== FORMULA_WITHOUT_VALUE) formulas++; row.push(value); }
    rows.push(row);
  }
  return { table: rows, formulas };
}
/**
 * Solo le prime righe di un foglio (per riconoscere le intestazioni), senza i limiti di righe e colonne: così un altro
 * foglio grande nello stesso file non blocca la lettura. sheetTable si chiama poi solo sul foglio scelto.
 */
export function headTable(sheet: Worksheet, rows = HEADER_SCAN_ROWS, columns = MAX_COLUMNS): unknown[][] {
  const out: unknown[][] = [];
  for (let r = 1; r <= Math.min(rows, sheet.rowCount); r++) { const row: unknown[] = []; for (let c = 1; c <= columns; c++) row.push(cellValue(sheet.getCell(r, c).value)); out.push(row); }
  return out;
}
/** Colonne usate di un foglio, con lo stesso criterio di sheetTable (celle con un valore o una formula). */
function sheetWidth(sheet: Worksheet): number {
  let last = 0;
  sheet.eachRow(row => row.eachCell((cell, column) => { if (isFormulaCell(cell.value) || !isEmpty(simpleExcelValue(cell.value as CellValue))) last = Math.max(last, column); }));
  return last;
}
/**
 * Da aggiungere a «Nessun foglio contiene…»: un foglio più largo del limite può avere le intestazioni oltre le colonne
 * lette, e il messaggio lo dice invece di lasciar pensare che manchino.
 */
export function wideNote(sheets: Worksheet[], maxColumns = MAX_COLUMNS): string {
  const wide = sheets.map(sheet => ({ sheet, columns: sheetWidth(sheet) })).filter(x => x.columns > maxColumns);
  return wide.map(x => ` Il foglio «${x.sheet.name}» ha ${x.columns} colonne, il limite è ${maxColumns}: se le intestazioni sono oltre, spostale nelle prime ${maxColumns} colonne e cancella le colonne che non servono (il foglio deve restare entro ${maxColumns} colonne).`).join('');
}
export async function readInventoryFile(file: File): Promise<InventoryFile> {
  if (file.size > MAX_FILE_BYTES) throw new Error('Il file supera il limite di 5 MB.');
  if (!file.size) throw new Error('Il file è vuoto.');
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension === 'csv') {
    const { text, warning } = decodeCsv(new Uint8Array(await file.arrayBuffer()));
    const result = parseInventoryCsv(text);
    if (warning) result.warnings.unshift(warning);
    return result;
  }
  if (extension !== 'xlsx') throw new Error('Scegli un file Excel .xlsx oppure un CSV. Per i vecchi .xls, salva prima una copia .xlsx.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  checkXlsxArchive(bytes, 'l’inventario');
  const workbook = await newWorkbook();
  try { await workbook.xlsx.load(bytes as unknown as Parameters<typeof workbook.xlsx.load>[0]); }
  catch { throw new Error('Non riesco a leggere il file Excel. Salvalo come .xlsx senza password e riprova.'); }
  const found = workbook.worksheets.filter(sheet => { try { return locateHeader(headTable(sheet)) !== null; } catch { return true; } });
  const candidates = found.length === 1 ? [{ sheet: found[0], ...sheetTable(found[0]) }] : found.map(sheet => ({ sheet, table: [] as unknown[][], formulas: 0 }));
  if (candidates.length !== 1) throw new Error(candidates.length ? 'Più fogli contengono un inventario. Salva un file con un solo foglio da caricare.' : `Nessun foglio contiene ${required.map(titleOf).join(', ')}. Usa il modello dell’inventario.${wideNote(workbook.worksheets)}`);
  const result = parseInventoryRows(candidates[0].table);
  if (candidates[0].formulas) result.warnings.unshift(`${candidates[0].formulas} ${candidates[0].formulas === 1 ? 'cella con formula' : 'celle con formula'}: caricato il valore già calcolato e salvato nel file; le formule non vengono eseguite.`);
  return result;
}

/** Modello .xlsx: foglio Inventario vuoto (codice e lotto come Testo), foglio Articoli con i codici del catalogo e Istruzioni. */
export async function inventoryWorkbook(products: Product[]): Promise<Uint8Array> {
  const workbook = await newWorkbook();
  workbook.creator = 'Prima Colazione · Stabilimento';
  workbook.title = 'Modello inventario iniziale';
  const sheet = workbook.addWorksheet('Inventario', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = inventoryHeaders.map(h => ({ header: h.title, key: h.field, width: h.width }));
  sheet.getColumn('code').numFmt = '@';
  sheet.getColumn('lot').numFmt = '@';
  sheet.getColumn('expiry').numFmt = '@';
  sheet.getColumn('area').numFmt = '@';
  sheet.getColumn('note').numFmt = '@';
  const header = sheet.getRow(1); header.height = 30;
  header.eachCell(cell => { cell.font = { name: 'Calibri', bold: true, color: { argb: 'FFFFFFFF' }, size: 12 }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF007D75' } }; cell.alignment = { vertical: 'middle', wrapText: true }; });
  const list = workbook.addWorksheet('Articoli');
  list.columns = [{ header: 'Codice articolo (catalogo)', width: 26 }, { header: 'Descrizione', width: 60 }, { header: 'U.m.', width: 10 }];
  list.getColumn(1).numFmt = '@';
  for (const p of [...products].sort((a, b) => a.code.localeCompare(b.code))) list.addRow([p.code, p.name, p.unit]);
  const guide = workbook.addWorksheet('Istruzioni'); guide.columns = [{ width: 26 }, { width: 100 }];
  guide.addRows([
    ['Inventario iniziale', 'Una riga per articolo + lotto + area, dalla riga 2 del foglio Inventario. Solo merce contata davvero.'],
    ['Codice articolo', 'Il codice del catalogo (foglio Articoli). La colonna è Testo: gli zeri iniziali restano.'],
    ['Lotto', 'Il lotto scritto sul cartone, come testo. Al massimo 80 caratteri.'],
    ['Scadenza', 'gg/mm/aaaa, per esempio 30/11/2027. Facoltativa solo per gli imballaggi. Lo stesso lotto ha sempre la stessa scadenza. La merce già scaduta non si carica (decisione di Teo): scriverla non serve.'],
    ['Quantità', 'Numero intero da 1 in su, nell’unità dell’articolo (CRT = cartoni).'],
    ['Area', 'Una delle aree del gestionale. Vuota = area di produzione scelta in Configurazione.'],
    ['Note', 'Facoltative, finiscono nello storico con la riga. Al massimo 300 caratteri per riga e 20.000 in tutto il file.'],
    ['Prima di salvare', 'Il gestionale mostra l’anteprima riga per riga. Con un errore non si carica niente: correggi il file e caricalo di nuovo. Un lotto già presente nel gestionale non si carica, salvo scelta esplicita. Lo stesso file non si carica due volte.'],
    ['Limiti', `Al massimo ${INVENTORY_MAX_ROWS} righe, ${MAX_COLUMNS} colonne e 5 MB. Le formule non vengono eseguite: si usa il valore salvato.`],
  ]);
  guide.eachRow(row => { row.height = 40; row.alignment = { vertical: 'middle', wrapText: true }; });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
export async function downloadInventoryTemplate(products: Product[], now: string | Date = new Date()): Promise<string> {
  const name = `Modello_inventario_Prima_Colazione_${todayRome(now)}.xlsx`;
  downloadBytes(name, await inventoryWorkbook(products), XLSX_TYPE);
  return name;
}
