/**
 * Inventario iniziale da Excel o CSV (richiesta del PC reparto con l'ok di Teo, 01/12/2026; da confermare da Teo).
 * Qui si legge soltanto il file: ogni controllo sui dati (articolo, lotto, scadenza, quantità, area, doppioni) è in
 * planInventoryImport di lib/domain.ts, uguale per l'anteprima e per il server. Stessi limiti e messaggi del catalogo.
 */
import type { CellValue, Worksheet } from 'exceljs';
import { checkXlsxArchive, csvTable, decodeCsv, downloadBytes, isEmpty, MAX_FILE_BYTES, newWorkbook, simpleExcelValue, XLSX_TYPE } from './catalog-io.ts';
import { INVENTORY_MAX_ROWS, todayRome, type InventoryRowInput, type Product } from './domain.ts';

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
function mapHeader(row: unknown[]): { mapping: Mapping; repeated?: Field } {
  const mapping: Mapping = {};
  for (let column = 0; column < row.length; column++) {
    const key = normalizedHeader(row[column]);
    const field = Object.hasOwn(aliases, key) ? aliases[key] : undefined;
    if (!field) continue;
    if (mapping[field] !== undefined) return { mapping, repeated: field };
    mapping[field] = column;
  }
  return { mapping };
}
function locateHeader(rows: unknown[][]): { index: number; mapping: Mapping } | null {
  for (let index = 0; index < Math.min(rows.length, HEADER_SCAN_ROWS); index++) {
    const { mapping, repeated } = mapHeader(rows[index] ?? []);
    if (required.every(field => mapping[field] !== undefined)) {
      if (repeated) throw new Error(`La colonna ${titleOf(repeated)} compare più volte.`);
      return { index, mapping };
    }
  }
  return null;
}
const pad = (n: number) => String(n).padStart(2, '0');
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
/** Quantità: un numero resta numero (anche con decimali, li segnala il controllo); un testo di sole cifre diventa numero; il resto resta testo. */
function quantityOf(value: unknown): number | string {
  if (typeof value === 'number') return value;
  if (isEmpty(value)) return '';
  const text = String(value).trim();
  return /^\d{1,10}$/.test(text) ? Number(text) : text;
}
function cellText(value: unknown, label: string, row: number): string {
  if (isEmpty(value)) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (value instanceof Date) throw new Error(`Riga ${row}, ${label}: la cella è una data. Scrivi il valore come testo.`);
  throw new Error(`Riga ${row}, ${label}: usa un valore semplice, senza errori o collegamenti.`);
}

/** Righe del foglio (array di celle) → righe dell'inventario. Errori di forma del file: eccezione; errori dei dati: nell'anteprima. */
export function parseInventoryRows(table: unknown[][]): InventoryFile {
  if (table.length > MAX_SHEET_ROWS) throw new Error(`Il foglio ha ${table.length} righe: il limite è ${MAX_SHEET_ROWS} righe (intestazione compresa) e ${INVENTORY_MAX_ROWS} righe di inventario.`);
  const header = locateHeader(table);
  if (!header) throw new Error(`Intestazioni mancanti: servono ${required.map(titleOf).join(', ')} nella stessa riga, entro le prime ${HEADER_SCAN_ROWS}. Usa il modello dell’inventario.`);
  const warnings: string[] = [];
  const rows: InventoryRowInput[] = [];
  let numericCodes = 0, numericLots = 0;
  for (let index = header.index + 1; index < table.length; index++) {
    const cells = table[index] ?? [];
    if (!cells.some(value => value === FORMULA_WITHOUT_VALUE || !isEmpty(value))) continue;
    const number = index + 1;
    const at = (field: Field) => {
      const value = header.mapping[field] === undefined ? undefined : cells[header.mapping[field]!];
      if (value === FORMULA_WITHOUT_VALUE) throw new Error(`Riga ${number}, ${titleOf(field).replace(/ \(.*\)$/, '')}: la formula non ha un valore salvato utilizzabile. Apri il file in Excel, ricalcola e salva, oppure incolla i valori.`);
      return value;
    };
    const code = at('code'), lot = at('lot');
    if (typeof code === 'number') numericCodes++;
    if (typeof lot === 'number') numericLots++;
    rows.push({
      row: number,
      code: cellText(code, 'Codice articolo', number).toUpperCase(),
      lot: cellText(lot, 'Lotto', number),
      expiry: inventoryDay(at('expiry')),
      quantity: quantityOf(at('quantity')),
      area: cellText(at('area'), 'Area', number),
      note: cellText(at('note'), 'Note', number),
    });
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
function sheetTable(sheet: Worksheet): { table: unknown[][]; formulas: number } {
  let lastRow = 0, lastColumn = 0;
  sheet.eachRow((row, rowNumber) => row.eachCell((cell, column) => { if (isFormulaCell(cell.value) || !isEmpty(simpleExcelValue(cell.value as CellValue))) { lastRow = rowNumber; lastColumn = Math.max(lastColumn, column); } }));
  if (lastRow > MAX_SHEET_ROWS) throw new Error(`Il foglio «${sheet.name}» ha ${lastRow} righe: il limite è ${MAX_SHEET_ROWS}.`);
  if (lastColumn > MAX_COLUMNS) throw new Error(`Il foglio «${sheet.name}» ha ${lastColumn} colonne: il limite è ${MAX_COLUMNS}.`);
  const rows: unknown[][] = [];
  let formulas = 0;
  for (let r = 1; r <= lastRow; r++) {
    const row: unknown[] = [];
    for (let c = 1; c <= lastColumn; c++) { const raw = sheet.getCell(r, c).value; const value = cellValue(raw); if (isFormulaCell(raw) && value !== FORMULA_WITHOUT_VALUE) formulas++; row.push(value); }
    rows.push(row);
  }
  return { table: rows, formulas };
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
  const candidates = workbook.worksheets.map(sheet => ({ sheet, ...sheetTable(sheet) })).filter(item => { try { return locateHeader(item.table) !== null; } catch { return true; } });
  if (candidates.length !== 1) throw new Error(candidates.length ? 'Più fogli contengono un inventario. Salva un file con un solo foglio da caricare.' : `Nessun foglio contiene ${required.map(titleOf).join(', ')}. Usa il modello dell’inventario.`);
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
    ['Scadenza', 'gg/mm/aaaa, per esempio 30/11/2027. Facoltativa solo per gli imballaggi. Lo stesso lotto ha sempre la stessa scadenza.'],
    ['Quantità', 'Numero intero da 1 in su, nell’unità dell’articolo (CRT = cartoni).'],
    ['Area', 'Una delle aree del gestionale. Vuota = area di produzione scelta in Configurazione.'],
    ['Note', 'Facoltative, finiscono nello storico.'],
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
