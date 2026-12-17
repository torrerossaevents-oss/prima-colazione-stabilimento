/**
 * Anagrafica clienti da CSV o Excel (richiesta di Teo dal PC reparto, 02/12/2026). Qui si legge soltanto il file:
 * i controlli (codice, P.IVA, codice fiscale, CAP, provincia, consegna, indirizzi, doppioni) sono in planCustomerImport
 * di lib/domain.ts, uguali per l'anteprima e per il server. Stessi limiti e messaggi dell'inventario e del catalogo.
 */
import { checkXlsxArchive, csvTable, decodeCsv, downloadBytes, isEmpty, MAX_FILE_BYTES, newWorkbook, XLSX_TYPE } from './catalog-io.ts';
import { FORMULA_WITHOUT_VALUE, headTable, oddCell, sheetTable, wideNote } from './inventory-io.ts';
import { CUSTOMER_ADDRESSES_MAX, CUSTOMER_IMPORT_MAX_ROWS, CUSTOMERS_MAX, PRICE_LISTS, todayRome, type CustomerField, type CustomerRowInput, type PriceListKey } from './domain.ts';

export type CustomerFile = { rows: CustomerRowInput[]; warnings: string[] };
/** Nomi dei listini delle impostazioni (PR G): la colonna «listino» accetta il numero oppure il nome. */
export type CustomerFileOptions = { names?: Partial<Record<PriceListKey, string>> };
const MAX_SHEET_ROWS = 400;
const MAX_COLUMNS = 40;
const HEADER_SCAN_ROWS = 20;
/** Colonne del file, nell'ordine del modello (separate da «;» nel CSV). */
export const customerHeaders: { field: CustomerField; title: string; width: number }[] = [
  { field: 'code', title: 'codice', width: 12 },
  { field: 'secondaryCode', title: 'cod_secondario', width: 14 },
  { field: 'name', title: 'ragione_sociale', width: 40 },
  { field: 'vatNumber', title: 'partita_iva', width: 16 },
  { field: 'taxCode', title: 'codice_fiscale', width: 20 },
  { field: 'legalAddress', title: 'sede_legale_indirizzo', width: 36 },
  { field: 'legalCap', title: 'sede_legale_cap', width: 10 },
  { field: 'legalCity', title: 'sede_legale_comune', width: 24 },
  { field: 'legalProvince', title: 'sede_legale_prov', width: 10 },
  { field: 'delivery', title: 'consegna', width: 12 },
  { field: 'addresses', title: 'indirizzo_consegna', width: 50 },
  { field: 'note', title: 'note', width: 40 },
  // Carichi (dal 11/12/2026): in fondo, così le colonne di prima restano al loro posto. Cella vuota = resta il salvato.
  { field: 'phone', title: 'telefono', width: 18 },
  { field: 'email', title: 'email', width: 30 },
  { field: 'gdo', title: 'gdo', width: 8 },
  { field: 'minResidualPercent', title: 'vita_residua_min', width: 16 },
  { field: 'deliveryWindow', title: 'orario_consegna', width: 18 },
  // Listino (PR G, pezzo G2): da 1 a 8, oppure il nome scritto nelle impostazioni. Vuoto = resta il salvato.
  { field: 'priceList', title: 'listino', width: 10 },
];
const aliases: Record<string, CustomerField> = {
  codice: 'code', codicecliente: 'code', codcliente: 'code', cod: 'code',
  codsecondario: 'secondaryCode', codicesecondario: 'secondaryCode', secondario: 'secondaryCode',
  ragionesociale: 'name', denominazione: 'name', cliente: 'name', nome: 'name',
  partitaiva: 'vatNumber', piva: 'vatNumber',
  codicefiscale: 'taxCode', codfiscale: 'taxCode', cf: 'taxCode',
  sedelegaleindirizzo: 'legalAddress', indirizzo: 'legalAddress', indirizzosedelegale: 'legalAddress',
  sedelegalecap: 'legalCap', cap: 'legalCap',
  sedelegalecomune: 'legalCity', comune: 'legalCity', citta: 'legalCity', localita: 'legalCity', sedelegalelocalita: 'legalCity',
  sedelegaleprov: 'legalProvince', sedelegaleprovincia: 'legalProvince', provincia: 'legalProvince', prov: 'legalProvince',
  consegna: 'delivery', modoconsegna: 'delivery', mododiconsegna: 'delivery', consegnaabituale: 'delivery', consegnaritiro: 'delivery',
  indirizzoconsegna: 'addresses', indirizzodiconsegna: 'addresses', indirizziconsegna: 'addresses', indirizzidiconsegna: 'addresses',
  note: 'note', nota: 'note',
  telefono: 'phone', tel: 'phone', cellulare: 'phone',
  email: 'email', mail: 'email',
  gdo: 'gdo', clientegdo: 'gdo', grandedistribuzione: 'gdo',
  vitaresiduamin: 'minResidualPercent', vitaresiduaminima: 'minResidualPercent', vitaresidua: 'minResidualPercent',
  orarioconsegna: 'deliveryWindow', orariodiconsegna: 'deliveryWindow', fasciaoraria: 'deliveryWindow',
  listino: 'priceList', listinocliente: 'priceList', numerolistino: 'priceList', listinoarticolo: 'priceList', listinogenerale: 'priceList',
};
const required: CustomerField[] = ['code', 'name'];
const titleOf = (field: CustomerField) => customerHeaders.find(h => h.field === field)!.title;
function normalizedHeader(value: unknown): string {
  return typeof value === 'string' ? value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '') : '';
}
type Mapping = Partial<Record<CustomerField, number>>;
/** Intestazioni secondarie: se nella stessa riga c'è anche quella principale della colonna, si ignorano con un avviso. */
const secondaryAliases = new Set(['localita', 'sedelegalelocalita', 'mododiconsegna', 'consegnaabituale', 'indirizzodiconsegna', 'listinogenerale']);
/**
 * «Listino generale» accanto a «Listino articolo» (o «Listino») non si ignora: vale per le righe con il listino articolo
 * vuoto, come in tsCustomerPriceList (articolo → generale → predefinito; revisione del reparto del 17/12/2026, difetto 3,
 * tests/revisione-reparto-g5.test.ts).
 */
const fallbackAliases = new Set(['listinogenerale']);
type HeaderCell = { column: number; title: string; secondary: boolean; fallback: boolean };
/** repeated: per ogni colonna ripetuta, le intestazioni come sono scritte nel file (per il messaggio). */
function mapHeader(row: unknown[]): { mapping: Mapping; fallback: Mapping; repeated: string[][]; unknown: string[]; ignored: string[] } {
  const mapping: Mapping = {}; const fallback: Mapping = {}; const found: Partial<Record<CustomerField, HeaderCell[]>> = {}; const unknown: string[] = []; const ignored: string[] = [];
  for (let column = 0; column < row.length; column++) {
    const key = normalizedHeader(row[column]);
    const field = Object.hasOwn(aliases, key) ? aliases[key] : undefined;
    if (!field) { if (!isEmpty(row[column]) && typeof row[column] === 'string') unknown.push(`«${String(row[column]).trim()}»`); continue; }
    (found[field] ??= []).push({ column, title: String(row[column]).trim(), secondary: secondaryAliases.has(key), fallback: fallbackAliases.has(key) });
  }
  const repeated: string[][] = [];
  for (const [field, list] of Object.entries(found) as [CustomerField, HeaderCell[]][]) {
    const primary = list.filter(x => !x.secondary);
    const used = primary.length ? primary : list;
    if (used.length > 1) repeated.push(used.map(x => x.title));
    mapping[field] = used[0].column;
    if (primary.length) for (const x of list.filter(y => y.secondary)) {
      if (x.fallback) { fallback[field] ??= x.column; continue; }
      ignored.push(`«${x.title}» (c’è già «${primary[0].title}»)`);
    }
  }
  return { mapping, fallback, repeated, unknown, ignored };
}
function locateHeader(rows: unknown[][]): { index: number; mapping: Mapping; fallback: Mapping; unknown: string[]; ignored: string[] } | null {
  for (let index = 0; index < Math.min(rows.length, HEADER_SCAN_ROWS); index++) {
    const { mapping, fallback, repeated, unknown, ignored } = mapHeader(rows[index] ?? []);
    if (required.every(field => mapping[field] !== undefined)) {
      if (repeated.length) throw new Error(`Intestazioni che indicano la stessa colonna: ${repeated.map(list => list.map(t => `«${t}»`).join(' e ')).join('; ')}. Lasciane una sola per colonna.`);
      return { index, mapping, fallback, unknown, ignored };
    }
  }
  return null;
}
/** Cifre che Excel ha trasformato in numero: tornano testo con gli zeri iniziali (P.IVA 11, CAP 5). */
const padded = (value: number, length: number) => Number.isSafeInteger(value) && value >= 0 && String(value).length <= length ? String(value).padStart(length, '0') : String(value);

/**
 * Righe del foglio (array di celle) → righe dei clienti. Errori di forma del file (intestazioni, limiti): eccezione.
 * Una cella sbagliata (data, collegamento, errore, formula senza valore) è un errore di quella riga, nell'anteprima.
 */
/**
 * Listino della colonna «listino»: il numero così com'è, «Listino 3» → 3, un nome dei listini delle impostazioni → il suo
 * numero. Un nome sconosciuto resta testo: lo segnala planCustomerImport sulla riga.
 */
function listinoText(text: string, options: CustomerFileOptions): string {
  const number = /^(?:listino\s*)?0*(\d{1,2})$/i.exec(text);
  if (number) return number[1];
  const wanted = text.toLocaleLowerCase('it');
  const key = PRICE_LISTS.find(k => options.names?.[k]?.trim().toLocaleLowerCase('it') === wanted);
  return key ?? text;
}
export function parseCustomerRows(table: unknown[][], options: CustomerFileOptions = {}): CustomerFile {
  if (table.length > MAX_SHEET_ROWS) throw new Error(`Il foglio ha ${table.length} righe: il limite è ${MAX_SHEET_ROWS} righe (intestazione compresa) e ${CUSTOMER_IMPORT_MAX_ROWS} clienti.`);
  const header = locateHeader(table);
  if (!header) throw new Error(`Intestazioni mancanti: servono almeno ${required.map(titleOf).join(' e ')} nella stessa riga, entro le prime ${HEADER_SCAN_ROWS}. Usa il modello dei clienti.`);
  const warnings: string[] = [];
  if (header.unknown.length) warnings.push(`Colonne non riconosciute e ignorate: ${header.unknown.join(', ')}.`);
  if (header.ignored.length) warnings.push(`Colonne ignorate perché c’è già quella principale: ${header.ignored.join(', ')}.`);
  const rows: CustomerRowInput[] = [];
  let paddedVat = 0, paddedCap = 0, numericCodes = 0, numericPhones = 0;
  for (let index = header.index + 1; index < table.length; index++) {
    const cells = table[index] ?? [];
    if (!cells.some(value => value === FORMULA_WITHOUT_VALUE || !isEmpty(value))) continue;
    const issues: { field: CustomerField; text: string }[] = [];
    const raw = (field: CustomerField, column = header.mapping[field]) => column === undefined ? undefined : cells[column];
    const plain = (field: CustomerField, pad?: number, column = header.mapping[field]): string => {
      const value = raw(field, column);
      if (isEmpty(value)) return '';
      if (typeof value === 'string') return value.trim();
      // Uno 0 numerico è di solito un CERCA.VERT o un collegamento a una cella vuota: mai un valore da salvare.
      if (value === 0 && field !== 'secondaryCode') { issues.push({ field, text: `${titleOf(field)}: la cella contiene 0 (di solito una formula o un collegamento a una cella vuota), che non è un valore: correggi la cella.` }); return ''; }
      if (typeof value === 'number' && Number.isFinite(value)) {
        if (pad) { const text = padded(value, pad); if (text !== String(value)) { if (pad === 5) paddedCap++; else paddedVat++; } return text; }
        if (field === 'code' || field === 'secondaryCode') numericCodes++;
        // Un telefono come numero ha perso lo 0 iniziale (045 → 45): non si indovina, si avvisa.
        if (field === 'phone') numericPhones++;
        return String(value);
      }
      if (field === 'note' && value instanceof Date && Number.isFinite(value.getTime())) return `${String(value.getUTCDate()).padStart(2, '0')}/${String(value.getUTCMonth() + 1).padStart(2, '0')}/${value.getUTCFullYear()}`;
      issues.push({ field, text: `${titleOf(field)}: ${oddCell(value)}.` });
      return '';
    };
    const row: CustomerRowInput = {
      row: index + 1, code: plain('code').toUpperCase(), secondaryCode: plain('secondaryCode'), name: plain('name'),
      vatNumber: plain('vatNumber', 11), taxCode: plain('taxCode', 11), legalAddress: plain('legalAddress'), legalCap: plain('legalCap', 5),
      legalCity: plain('legalCity'), legalProvince: plain('legalProvince'), delivery: plain('delivery'), addresses: plain('addresses'), note: plain('note'),
      phone: plain('phone'), email: plain('email'), gdo: plain('gdo'), minResidualPercent: plain('minResidualPercent'), deliveryWindow: plain('deliveryWindow'),
      priceList: listinoText(plain('priceList') || (header.fallback.priceList === undefined ? '' : plain('priceList', undefined, header.fallback.priceList)), options),
    };
    if (issues.length) row.issues = issues;
    rows.push(row);
  }
  if (!rows.length) throw new Error('Il file non contiene clienti. Compila almeno una riga del modello, dalla riga 2.');
  if (rows.length > CUSTOMER_IMPORT_MAX_ROWS) throw new Error(`Il file contiene ${rows.length} righe: al massimo ${CUSTOMER_IMPORT_MAX_ROWS} clienti per file.`);
  if (paddedVat) warnings.push(`${paddedVat} ${paddedVat === 1 ? 'partita IVA o codice fiscale scritto' : 'partite IVA o codici fiscali scritti'} come numero: rimessi gli zeri iniziali (11 cifre). Controlla la colonna «P.IVA / Cod. fiscale» dell’anteprima.`);
  if (paddedCap) warnings.push(`${paddedCap} ${paddedCap === 1 ? 'CAP scritto' : 'CAP scritti'} come numero: rimessi gli zeri iniziali (5 cifre). Controlla la colonna «CAP» dell’anteprima.`);
  if (numericPhones) warnings.push(`${numericPhones} ${numericPhones === 1 ? 'telefono scritto' : 'telefoni scritti'} come numero: Excel toglie lo 0 iniziale (045 diventa 45). Controlla la colonna «Contatti e GDO» dell’anteprima e nel file scrivi i telefoni come testo.`);
  if (numericCodes) warnings.push(`${numericCodes} ${numericCodes === 1 ? 'codice cliente o secondario scritto' : 'codici cliente o secondari scritti'} come numero: se in TeamSystem hanno zeri iniziali, Excel li ha tolti; scrivili come testo (nel modello le colonne sono già Testo).`);
  return { rows, warnings };
}

export function parseCustomerCsv(input: string, options: CustomerFileOptions = {}): CustomerFile {
  if (new TextEncoder().encode(input).byteLength > MAX_FILE_BYTES) throw new Error('Il file supera il limite di 5 MB.');
  return parseCustomerRows(csvTable(input, {
    maxRows: MAX_SHEET_ROWS, maxColumns: MAX_COLUMNS,
    columns: row => `Il CSV, alla riga ${row}, supera ${MAX_COLUMNS} colonne: il limite è ${MAX_COLUMNS}. Elimina le colonne estranee ai clienti.`,
    rows: () => `Il CSV supera ${MAX_SHEET_ROWS} righe: il limite è ${MAX_SHEET_ROWS} righe e ${CUSTOMER_IMPORT_MAX_ROWS} clienti.`,
  }), options);
}
export async function readCustomerFile(file: File, options: CustomerFileOptions = {}): Promise<CustomerFile> {
  if (file.size > MAX_FILE_BYTES) throw new Error('Il file supera il limite di 5 MB.');
  if (!file.size) throw new Error('Il file è vuoto.');
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension === 'csv' || extension === 'txt') {
    const { text, warning } = decodeCsv(new Uint8Array(await file.arrayBuffer()));
    const result = parseCustomerCsv(text, options);
    if (warning) result.warnings.unshift(warning);
    return result;
  }
  if (extension !== 'xlsx') throw new Error('Scegli un file Excel .xlsx oppure un CSV. Per i vecchi .xls, salva prima una copia .xlsx.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  checkXlsxArchive(bytes, 'i clienti');
  const workbook = await newWorkbook();
  try { await workbook.xlsx.load(bytes as unknown as Parameters<typeof workbook.xlsx.load>[0]); }
  catch { throw new Error('Non riesco a leggere il file Excel. Salvalo come .xlsx senza password e riprova.'); }
  const found = workbook.worksheets.filter(sheet => { try { return locateHeader(headTable(sheet, HEADER_SCAN_ROWS, MAX_COLUMNS)) !== null; } catch { return true; } });
  const candidates = found.length === 1 ? [{ sheet: found[0], ...sheetTable(found[0], MAX_SHEET_ROWS, MAX_COLUMNS) }] : found.map(sheet => ({ sheet, table: [] as unknown[][], formulas: 0 }));
  if (candidates.length !== 1) throw new Error(candidates.length ? 'Più fogli contengono dei clienti. Salva un file con un solo foglio da importare.' : `Nessun foglio contiene le colonne ${required.map(titleOf).join(' e ')}. Usa il modello dei clienti.${wideNote(workbook.worksheets, MAX_COLUMNS)}`);
  const result = parseCustomerRows(candidates[0].table, options);
  if (candidates[0].formulas) result.warnings.unshift(`${candidates[0].formulas} ${candidates[0].formulas === 1 ? 'cella con formula' : 'celle con formula'}: importato il valore già calcolato e salvato nel file; le formule non vengono eseguite.`);
  return result;
}

/** Modello .xlsx: foglio Clienti vuoto (tutte le colonne Testo, così restano gli zeri iniziali) e Istruzioni. */
export async function customerWorkbook(): Promise<Uint8Array> {
  const workbook = await newWorkbook();
  workbook.creator = 'Prima Colazione · Stabilimento';
  workbook.title = 'Modello anagrafica clienti';
  const sheet = workbook.addWorksheet('Clienti', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = customerHeaders.map(h => ({ header: h.title, key: h.field, width: h.width }));
  for (const h of customerHeaders) sheet.getColumn(h.field).numFmt = '@';
  const header = sheet.getRow(1); header.height = 24;
  header.eachCell(cell => { cell.font = { name: 'Calibri', bold: true, color: { argb: 'FFFFFFFF' }, size: 12 }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF007D75' } }; cell.alignment = { vertical: 'middle' }; });
  const guide = workbook.addWorksheet('Istruzioni'); guide.columns = [{ width: 24 }, { width: 100 }];
  guide.addRows([
    ['Anagrafica clienti', 'Una riga per cliente, dalla riga 2 del foglio Clienti. Si può salvare anche come CSV con il punto e virgola.'],
    ['codice', 'Obbligatorio. Il codice di TeamSystem, il numero PRIMA della barra nel report «Progressivi IVA clienti per elenchi». È la chiave: una riga con un codice già presente aggiorna quel cliente.'],
    ['cod_secondario', 'Il numero DOPO la barra. Si conserva soltanto. Se nel codice scrivi «1234/56», il gestionale lo divide da solo.'],
    ['ragione_sociale', 'La colonna deve esserci sempre. Per un cliente nuovo la cella è obbligatoria; per uno già presente una cella vuota tiene il nome salvato.'],
    ['partita_iva', '11 cifre, controllate con la cifra di controllo. Il prefisso IT si toglie da solo.'],
    ['codice_fiscale', '16 caratteri (anche per una ditta individuale) oppure 11 cifre. Controllato con il carattere di controllo.'],
    ['sede_legale_…', 'Indirizzo, CAP (5 cifre), comune e provincia della sede legale. Provincia: la sigla italiana (es. RM, NA) oppure EE per l’estero.'],
    ['consegna', 'Facoltativa: «noi» se di solito la consegniamo noi, «ritira» se di solito ritira il cliente a suo carico. Vuoto = non indicata. Nel nuovo ordine è solo un suggerimento: la scelta si fa ogni volta.'],
    ['indirizzo_consegna', `Facoltativo, diverso dalla sede legale. Più indirizzi separati da « | »; un nome facoltativo tra parentesi quadre all’inizio, per esempio «[Magazzino] Via di Prova 1, 00100 Città». Al massimo ${CUSTOMER_ADDRESSES_MAX} per cliente.`],
    ['note', 'Facoltative, al massimo 300 caratteri.'],
    ['telefono', 'Facoltativo: serve per avvisare il cliente in caso di richiamo di un lotto. Solo cifre, spazi e + ( ) . / -, almeno 6 cifre.'],
    ['email', 'Facoltativa, per il richiamo di un lotto. Un indirizzo come nome@dominio.it.'],
    ['gdo', 'Cliente della grande distribuzione: «sì» oppure «no». Vuoto = resta com’è.'],
    ['vita_residua_min', 'Vita residua minima alla consegna, in per cento della durata: scrivi 70 per il 70 per cento (non 0,7). Da 1 a 100. Per ora è solo un avviso sulla scheda di carico.'],
    ['orario_consegna', 'Facoltativo, al massimo 60 caratteri, per esempio 06:00-08:00: mette in ordine il giro delle consegne.'],
    ['listino', 'Facoltativo: il numero del listino di TeamSystem, da 1 a 8, oppure il suo nome scritto nelle impostazioni dei listini. Vuoto = resta quello salvato; senza listino vale il listino predefinito.'],
    ['Aggiornamento', 'Un cliente già presente si aggiorna solo con le celle piene: una cella vuota tiene il valore salvato. Gli indirizzi nuovi si aggiungono a quelli salvati. L’import non cancella e non disattiva mai nessun cliente.'],
    ['Prima di salvare', 'Il gestionale mostra l’anteprima: nuovi, aggiornati, già uguali ed errori. Con un errore non si importa niente: correggi il file e caricalo di nuovo.'],
    ['Limiti', `Al massimo ${CUSTOMER_IMPORT_MAX_ROWS} righe per file, ${CUSTOMERS_MAX} clienti in tutto, ${MAX_COLUMNS} colonne e 5 MB. Le formule non vengono eseguite: si usa il valore salvato.`],
  ]);
  guide.eachRow(row => { row.height = 40; row.alignment = { vertical: 'middle', wrapText: true }; });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
export async function downloadCustomerTemplate(now: string | Date = new Date()): Promise<string> {
  const name = `Modello_clienti_Prima_Colazione_${todayRome(now)}.xlsx`;
  downloadBytes(name, await customerWorkbook(), XLSX_TYPE);
  return name;
}
