/**
 * Importazione del listino di TeamSystem (PR G, pezzo G2, 14/12/2026). Funzioni pure, tranne readTable che legge il file.
 *
 * Due file, con la forma delle griglie «PER GESTIONALE» di TeamSystem:
 * - articoli (.xlsx o .csv): codice, descrizione, unità di misura, IVA, «Prezzo vendita(1)»…«Prezzo vendita(8)»;
 * - clienti (.gam a tabulazioni in ISO-8859, oppure .csv/.xlsx): codice, «Listino articolo» (un nome), «Listino
 *   generale» (un numero), «% sconto» 1-3.
 * Le colonne si scelgono a video (guessMapping propone, la mappatura si ricorda nelle impostazioni). L'anteprima
 * (diffPriceList, diffCustomerLists) non scrive niente: si salva solo con «Conferma», con un'azione sola
 * (catalog.prices o customer.prices), tutto o niente. Una cella vuota toglie il prezzo (null); una colonna non scelta
 * lascia i prezzi come sono. Un'unità di misura diversa blocca la riga (un prezzo al pezzo non è un prezzo al cartone).
 * I file veri restano fuori dal repository: le prove usano solo file inventati con «PROVA».
 */
import { checkXlsxArchive, csvTable, decodeCsv, isEmpty, MAX_FILE_BYTES, newWorkbook, simpleExcelValue } from './catalog-io.ts';
import {
  CUSTOMER_DISCOUNTS_MAX, PRICE_LISTS, PRICE_TO_FIX_MAX, defaultPriceList, productPriceLists, sameUnit, tsUnitText,
  type Action, type CatalogPriceRow, type CustomerPriceRow, type PriceListKey, type PriceLists, type ProductInput, type State,
} from './domain.ts';
import { tsCustomerPriceList, type TsListSource } from './order-price.ts';

/** Il file dei clienti di TeamSystem ha più righe del catalogo: limiti larghi, il controllo vero è nelle azioni. */
const MAX_ROWS = 3000;
const MAX_COLUMNS = 200;
const HEADER_SCAN_ROWS = 20;
/** Seconda conferma (correzioni v4.1, punto 7): più del 30% delle righe cambiate, oppure un prezzo che varia più del 20%. */
export const BIG_ROWS_SHARE = 0.3;
export const BIG_PRICE_CHANGE = 0.2;
/** Avviso «listino vecchio» dopo 30 giorni (R6 del giudice listino). */
export const PRICE_LIST_OLD_DAYS = 30;

export type ImportKind = 'articoli' | 'clienti';
export type TableRow = { n: number; cells: unknown[] };
/** Tabella letta dal file: intestazioni come scritte, righe con il numero di riga del file. */
export type ImportTable = { fileName: string; headers: string[]; rows: TableRow[]; warnings: string[] };

type ListField = `list${PriceListKey}`;
export type ArticleField = 'code' | 'name' | 'unit' | 'unitsPerBox' | 'vat' | ListField;
export type CustomerTsField = 'code' | 'name' | 'listArticolo' | 'listGenerale' | 'sconto1' | 'sconto2' | 'sconto3';
export type FieldInfo<F extends string> = { key: F; label: string; required?: true };
export const ARTICLE_FIELDS: FieldInfo<ArticleField>[] = [
  { key: 'code', label: 'Codice articolo', required: true },
  { key: 'name', label: 'Descrizione' },
  { key: 'unit', label: 'Unità di misura', required: true },
  { key: 'unitsPerBox', label: 'Pezzi per cartone' },
  { key: 'vat', label: 'Aliquota IVA' },
  ...PRICE_LISTS.map(n => ({ key: `list${n}` as ListField, label: `Prezzo listino ${n}` })),
];
export const CUSTOMER_TS_FIELDS: FieldInfo<CustomerTsField>[] = [
  { key: 'code', label: 'Codice cliente', required: true },
  { key: 'name', label: 'Ragione sociale' },
  { key: 'listArticolo', label: 'Listino articolo' },
  { key: 'listGenerale', label: 'Listino generale' },
  { key: 'sconto1', label: '% sconto 1' },
  { key: 'sconto2', label: '% sconto 2' },
  { key: 'sconto3', label: '% sconto 3' },
];
/** Colonna del file per ogni campo (indice della colonna); assente = campo non nel file. */
export type Mapping = Partial<Record<string, number>>;

export function normalizedHeader(value: unknown): string {
  return typeof value === 'string' ? value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '') : '';
}
const ARTICLE_ALIASES: Record<string, ArticleField> = {
  codice: 'code', codicearticolo: 'code', codarticolo: 'code', codart: 'code', cod: 'code', articolo: 'code',
  descrizione: 'name', descrizionearticolo: 'name', descr: 'name', nome: 'name',
  um: 'unit', umprincipale: 'unit', unitadimisura: 'unit', unitamisura: 'unit', unitadimisuraprincipale: 'unit',
  pezziperconfezione: 'unitsPerBox', pezzipercartone: 'unitsPerBox', pezziconfezione: 'unitsPerBox', unitapercartone: 'unitsPerBox', qtaperconfezione: 'unitsPerBox',
  aliquotaiva: 'vat', iva: 'vat', codiceiva: 'vat', codiva: 'vat', aliquota: 'vat', ivavendita: 'vat', aliquotaivavendita: 'vat',
};
const CUSTOMER_ALIASES: Record<string, CustomerTsField> = {
  codice: 'code', codicecliente: 'code', codcliente: 'code', cod: 'code', conto: 'code', codiceconto: 'code',
  ragionesociale: 'name', descrizione: 'name', denominazione: 'name', nome: 'name',
  listinoarticolo: 'listArticolo', listinoart: 'listArticolo', listart: 'listArticolo',
  listinogenerale: 'listGenerale', listinogen: 'listGenerale', listino: 'listGenerale', numerolistino: 'listGenerale',
  sconto: 'sconto1', sconto1: 'sconto1', percsconto1: 'sconto1', sc1: 'sconto1', scontocliente: 'sconto1',
  sconto2: 'sconto2', percsconto2: 'sconto2', sc2: 'sconto2',
  sconto3: 'sconto3', percsconto3: 'sconto3', sc3: 'sconto3',
};
/**
 * Listino di un prezzo dall'intestazione: «Prezzo vendita(3)», «Listino 3», «Prezzo listino 3», «Listino 3 - nome».
 * Mai i prezzi IVA compresa («ivato», «lordo»): nel file di TeamSystem ci sono tutti e due.
 */
function listOfHeader(key: string): PriceListKey | undefined {
  if (/ivat|lord|ivacompresa|coniva/.test(key)) return undefined;
  const plain = /^(?:prezzo)?(?:di)?(?:vendita)?(?:listino)?(?:netto)?([1-8])$/.exec(key);
  if (plain && key !== plain[1]) return plain[1] as PriceListKey;
  const named = /^listino([1-8])(?![0-9])/.exec(key);
  return named ? named[1] as PriceListKey : undefined;
}
function fieldOfHeader(kind: ImportKind, title: unknown): string | undefined {
  const key = normalizedHeader(title);
  if (!key) return undefined;
  if (kind === 'clienti') return Object.hasOwn(CUSTOMER_ALIASES, key) ? CUSTOMER_ALIASES[key] : undefined;
  if (Object.hasOwn(ARTICLE_ALIASES, key)) return ARTICLE_ALIASES[key];
  const list = listOfHeader(key);
  return list ? `list${list}` : undefined;
}
/** Chiave della mappatura nelle impostazioni (carichi.priceImportMap): «aCode», «aList5», «cListArticolo»… */
export function settingsKey(kind: ImportKind, field: string): string { return (kind === 'articoli' ? 'a' : 'c') + field[0].toUpperCase() + field.slice(1); }
export function fieldsOf(kind: ImportKind): FieldInfo<string>[] { return kind === 'articoli' ? ARTICLE_FIELDS : CUSTOMER_TS_FIELDS; }

/**
 * Colonne proposte: prima quelle ricordate nelle impostazioni (stessa intestazione), poi i nomi conosciuti. Ogni colonna
 * va a un solo campo, la prima che la riconosce.
 */
export function guessMapping(kind: ImportKind, headers: string[], saved?: Record<string, string>): Mapping {
  const mapping: Mapping = {}; const used = new Set<number>();
  for (const { key } of fieldsOf(kind)) {
    const title = saved?.[settingsKey(kind, key)];
    if (!title) continue;
    const column = headers.findIndex((h, i) => !used.has(i) && normalizedHeader(h) === normalizedHeader(title));
    if (column >= 0) { mapping[key] = column; used.add(column); }
  }
  headers.forEach((title, column) => {
    if (used.has(column)) return;
    const field = fieldOfHeader(kind, title);
    if (field && mapping[field] === undefined) { mapping[field] = column; used.add(column); }
  });
  return mapping;
}
/** Mappatura da ricordare: le intestazioni scelte per questo tipo di file, più quelle salvate dell'altro tipo. */
export function mappingForSettings(kind: ImportKind, headers: string[], mapping: Mapping, current?: Record<string, string>): Record<string, string> {
  const prefix = kind === 'articoli' ? 'a' : 'c';
  const out: Record<string, string> = Object.fromEntries(Object.entries(current ?? {}).filter(([k]) => !k.startsWith(prefix)));
  for (const { key } of fieldsOf(kind)) { const column = mapping[key]; const title = column === undefined ? '' : headers[column]?.trim(); if (title) out[settingsKey(kind, key)] = title.slice(0, 120); }
  return out;
}
export function sameMapping(a: Record<string, string> | undefined, b: Record<string, string>): boolean {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b)]);
  return [...keys].every(k => (a?.[k] ?? '') === (b[k] ?? ''));
}
/** Campi obbligatori senza colonna. */
export function missingFields(kind: ImportKind, mapping: Mapping): string[] { return fieldsOf(kind).filter(f => f.required && mapping[f.key] === undefined).map(f => f.label); }

/**
 * Riga delle intestazioni: fra le prime 20, quella con più colonne riconosciute (almeno il codice); altrimenti la prima
 * riga non vuota. Le righe dopo, non vuote, sono i dati.
 */
export function tableFromRows(raw: unknown[][], fileName = '', kind?: ImportKind): ImportTable {
  if (raw.length > MAX_ROWS + 1) throw new Error(`Il file ha ${raw.length} righe: al massimo ${MAX_ROWS}.`);
  const kinds: ImportKind[] = kind ? [kind] : ['articoli', 'clienti'];
  let header = -1; let best = 0;
  for (let i = 0; i < Math.min(raw.length, HEADER_SCAN_ROWS); i++) {
    const row = raw[i] ?? [];
    for (const k of kinds) {
      const found = row.map(cell => fieldOfHeader(k, cell)).filter(Boolean);
      if (found.includes('code') && found.length > best) { best = found.length; header = i; }
    }
  }
  if (header < 0) header = raw.findIndex(row => (row ?? []).some(cell => !isEmpty(cell)));
  if (header < 0) throw new Error('Il file è vuoto: nessuna riga da leggere.');
  const headers = (raw[header] ?? []).map(cell => (cell === null || cell === undefined ? '' : String(cell).trim()));
  const rows: TableRow[] = [];
  for (let i = header + 1; i < raw.length; i++) { const cells = raw[i] ?? []; if (cells.some(cell => !isEmpty(cell))) rows.push({ n: i + 1, cells }); }
  if (!rows.length) throw new Error('Il file non ha righe sotto le intestazioni.');
  return { fileName, headers, rows, warnings: [] };
}

/** Legge .xlsx, .csv, .txt, .tsv e .gam (testo a tabulazioni di TeamSystem, ISO-8859). Nessuna formula viene eseguita. */
export async function readTable(file: File, kind?: ImportKind): Promise<ImportTable> {
  if (file.size > MAX_FILE_BYTES) throw new Error('Il file supera il limite di 5 MB.');
  if (!file.size) throw new Error('Il file è vuoto.');
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (['csv', 'txt', 'tsv', 'gam'].includes(extension)) {
    const { text, warning } = decodeCsv(bytes);
    const table = tableFromRows(csvTable(text, {
      maxRows: MAX_ROWS + 1, maxColumns: MAX_COLUMNS,
      columns: row => `Il file, alla riga ${row}, supera ${MAX_COLUMNS} colonne.`,
      rows: () => `Il file supera ${MAX_ROWS} righe.`,
    }), file.name, kind);
    // Il .gam di TeamSystem è in ISO-8859 per natura: l'avviso sulla codifica serve solo per i CSV.
    if (warning && extension !== 'gam') table.warnings.unshift(warning);
    return table;
  }
  if (extension !== 'xlsx') throw new Error('Scegli un file Excel .xlsx, un CSV oppure il file .gam esportato da TeamSystem.');
  checkXlsxArchive(bytes, 'il listino');
  const workbook = await newWorkbook();
  try { await workbook.xlsx.load(bytes as unknown as Parameters<typeof workbook.xlsx.load>[0]); }
  catch { throw new Error('Non riesco a leggere il file Excel. Salvalo come .xlsx senza password e riprova.'); }
  const tables: ImportTable[] = [];
  for (const sheet of workbook.worksheets) {
    let lastRow = 0, lastColumn = 0;
    sheet.eachRow((row, rowNumber) => row.eachCell((cell, column) => { if (!isEmpty(simpleExcelValue(cell.value))) { lastRow = rowNumber; lastColumn = Math.max(lastColumn, column); } }));
    if (!lastRow) continue;
    if (lastRow > MAX_ROWS + 1) throw new Error(`Il foglio «${sheet.name}» ha ${lastRow} righe: al massimo ${MAX_ROWS}.`);
    if (lastColumn > MAX_COLUMNS) throw new Error(`Il foglio «${sheet.name}» ha ${lastColumn} colonne: al massimo ${MAX_COLUMNS}.`);
    const raw: unknown[][] = [];
    for (let r = 1; r <= lastRow; r++) { const row: unknown[] = []; for (let c = 1; c <= lastColumn; c++) row.push(simpleExcelValue(sheet.getCell(r, c).value)); raw.push(row); }
    try { tables.push(tableFromRows(raw, file.name, kind)); } catch { /* foglio senza righe utili */ }
  }
  if (!tables.length) throw new Error('Il file Excel non ha fogli con righe da leggere.');
  const withCode = tables.filter(t => t.headers.some(h => fieldOfHeader(kind ?? 'articoli', h) === 'code'));
  const chosen = (withCode[0] ?? tables[0]);
  if (tables.length > 1) chosen.warnings.unshift(`Il file ha ${tables.length} fogli con dati: letto il primo che ha il codice.`);
  return chosen;
}

/** Testo di una cella: numeri come testo, date e oggetti come errore. */
function cellText(value: unknown): { text: string; error?: string; numeric?: boolean } {
  if (isEmpty(value)) return { text: '' };
  if (typeof value === 'string') return { text: value.replace(/[​-‍⁠﻿]/g, '').trim() };
  if (typeof value === 'number' && Number.isFinite(value)) return { text: String(value), numeric: true };
  if (typeof value === 'boolean') return { text: value ? 'sì' : 'no' };
  return { text: '', error: 'la cella non contiene un valore semplice (data, formula senza valore o collegamento)' };
}
/** Prezzo di una cella: vuota = null; numero, «3,2», «3.20», «1.234,567», «€ 3,20». Più di 3 decimali: arrotondato. */
export function parsePrice(value: unknown): { value: number | null; rounded?: number; error?: string } {
  if (isEmpty(value)) return { value: null };
  let amount: number;
  if (typeof value === 'number') amount = value;
  else {
    const cell = cellText(value); if (cell.error) return { value: null, error: cell.error };
    const raw = cell.text.replace(/\s|€/g, '');
    if (!raw) return { value: null };
    if (!raw.includes(',') && /^[1-9]\d{0,2}\.\d{3}$/.test(raw)) return { value: null, error: `«${raw}» è ambiguo (migliaia o decimali?)` };
    const valid = raw.includes(',') ? /^(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/.test(raw) : /^\d+(?:\.\d+)?$/.test(raw);
    if (!valid) return { value: null, error: `«${cell.text}» non è un prezzo` };
    amount = Number(raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw);
  }
  if (!Number.isFinite(amount) || amount < 0) return { value: null, error: `«${String(value)}» non è un prezzo (da 0 in su)` };
  if (amount > 999999.999) return { value: null, error: `«${String(value)}» è troppo alto` };
  const three = Math.round(amount * 1000) / 1000;
  // Un numero di Excel come 3,2000000000000002 è 3,2: niente avviso. Un prezzo con 4 o più decimali veri sì.
  return Math.abs(three - amount) > 1e-9 ? { value: three, rounded: amount } : { value: three };
}
/** Percentuale (IVA o sconto): «10», «10%», «10,5», 10. */
function parsePercent(value: unknown): { value: number | null; error?: boolean } {
  if (isEmpty(value)) return { value: null };
  if (typeof value === 'number') return Number.isFinite(value) ? { value } : { value: null, error: true };
  const cell = cellText(value); if (cell.error) return { value: null, error: true };
  const raw = cell.text.replace(/\s|%/g, '').replace(',', '.');
  if (!raw) return { value: null };
  if (!/^\d+(?:\.\d+)?$/.test(raw)) return { value: null, error: true };
  return { value: Number(raw) };
}
const money = (n: number) => n.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
const percentText = (n: number) => `${n.toLocaleString('it-IT', { maximumFractionDigits: 2 })}%`;

export type ArticleStatus = 'nuovo' | 'cambiato' | 'uguale' | 'da-sistemare';
/** Una variazione per listino (prima, dopo; null = tolto), IVA o unità di TeamSystem. */
export type PriceChange = { what: string; before: string; after: string; big?: boolean };
export type ArticleRow = {
  row: number; code: string; name: string; unit: string; status: ArticleStatus; productId?: string;
  /** Da sistemare: perché la riga non si importa. */
  problems: string[];
  /** Da controllare: si importa, ma va guardata (variazione grande, prezzo tolto, arrotondato, IVA non letta). */
  checks: string[];
  /** Diverso da TeamSystem: nome o pezzi per cartone, solo informazione (non si cambiano da qui). */
  differs: string[];
  changes: PriceChange[];
  /** Prezzi del file per listino (null = cella vuota). */
  prices: PriceLists;
  send?: CatalogPriceRow;
  /** Articolo nuovo: si crea solo con la spunta; createProblem dice perché non si può. */
  create?: ProductInput; createProblem?: string;
};
export type SecondConfirm = { needed: boolean; changedRows: number; matchedRows: number; bigPrices: number; removed: number; reasons: string[] };
export type ArticlePlan = {
  rows: ArticleRow[];
  counts: { nuovi: number; cambiati: number; uguali: number; daSistemare: number; daControllare: number; spariti: number };
  /** Articoli con prezzi nel gestionale che non sono nel file: i loro prezzi restano e risultano «non aggiornati». */
  spariti: { code: string; name: string }[];
  mappedLists: PriceListKey[];
  second: SecondConfirm;
  warnings: string[];
};

/**
 * Anteprima del listino degli articoli: confronta il file con il catalogo, senza cambiare niente. Le righe giuste di
 * articoli già nel catalogo (cambiate e uguali) vanno tutte a catalog.prices, così anche la data «aggiornato al» è giusta.
 */
export function diffPriceList(state: State, table: ImportTable, mapping: Mapping): ArticlePlan {
  const col = (cells: unknown[], field: ArticleField) => (mapping[field] === undefined ? undefined : cells[mapping[field]!]);
  const mappedLists = PRICE_LISTS.filter(n => mapping[`list${n}`] !== undefined);
  const byCode = new Map(state.products.map(p => [p.code.toUpperCase(), p]));
  const codeCount = new Map<string, number>();
  const codeOf = (cells: unknown[]) => cellText(col(cells, 'code')).text.toUpperCase();
  for (const { cells } of table.rows) { const code = codeOf(cells); if (code) codeCount.set(code, (codeCount.get(code) ?? 0) + 1); }
  const rows: ArticleRow[] = []; let numericCodes = 0;
  // Unità diverse, per coppia «nel file / nel gestionale»: si spiegano una volta in «Da sapere» (scheda delle 13:30: cn, CA…).
  const unitPairs = new Map<string, { file: string; ours: string; n: number }>();
  for (const { n, cells } of table.rows) {
    const codeCell = cellText(col(cells, 'code'));
    if (codeCell.numeric) numericCodes++;
    const code = codeCell.text.toUpperCase();
    const name = cellText(col(cells, 'name')).text;
    const unitText = cellText(col(cells, 'unit')).text;
    const r: ArticleRow = { row: n, code, name, unit: unitText, status: 'uguale', problems: [], checks: [], differs: [], changes: [], prices: {} };
    rows.push(r);
    if (!code) { r.problems.push('Manca il codice dell’articolo.'); r.status = 'da-sistemare'; continue; }
    if ((codeCount.get(code) ?? 0) > 1) r.problems.push(`Il codice ${code} compare ${codeCount.get(code)} volte nel file: ogni articolo una volta sola.`);
    if (!unitText) r.problems.push('Manca l’unità di misura nel file: senza non si può controllare il prezzo.');
    for (const list of mappedLists) {
      const p = parsePrice(col(cells, `list${list}`));
      if (p.error) { r.problems.push(`Listino ${list}: ${p.error}.`); continue; }
      r.prices[list] = p.value;
      if (p.rounded !== undefined) r.checks.push(`Listino ${list}: ${String(p.rounded).replace('.', ',')} ha più di 3 decimali, arrotondato a ${money(p.value!)}.`);
    }
    let vat: number | undefined;
    if (mapping.vat !== undefined) {
      const v = parsePercent(col(cells, 'vat'));
      if (v.error || (v.value !== null && (v.value > 100 || Math.abs(v.value * 100 - Math.round(v.value * 100)) > 1e-6))) r.checks.push(`IVA «${cellText(col(cells, 'vat')).text}» non letta: resta quella salvata.`);
      else if (v.value !== null) vat = v.value;
    }
    const product = byCode.get(code);
    if (product) {
      r.productId = product.id;
      const ours = product.tsUnit ?? product.unit;
      if (unitText && !sameUnit(ours, unitText)) {
        r.problems.push(`Unità di misura diversa: ${unitText} nel file, ${ours} nel gestionale. Il prezzo non si importa: sistema l’articolo.`);
        const key = `${tsUnitText(unitText)}|${tsUnitText(ours)}`; const pair = unitPairs.get(key) ?? { file: unitText, ours, n: 0 }; pair.n++; unitPairs.set(key, pair);
      }
      if (name && name.toLocaleLowerCase('it').replace(/\s+/g, ' ') !== product.name.toLocaleLowerCase('it').replace(/\s+/g, ' ')) r.differs.push(`descrizione «${name}»`);
      const upb = parsePercent(col(cells, 'unitsPerBox')).value;
      if (upb !== null && Number.isSafeInteger(upb) && upb > 0 && upb !== product.unitsPerBox && !sameUnit(ours, 'crt')) r.differs.push(`pezzi per cartone ${upb} (nel gestionale ${product.unitsPerBox})`);
      if (r.problems.length) { r.status = 'da-sistemare'; continue; }
      const before = productPriceLists(product);
      for (const list of mappedLists) {
        const after = r.prices[list] ?? null; const old = before[list];
        if (after === (old ?? null)) continue;
        const big = old === undefined ? false : after === null ? true : old === 0 ? after !== 0 : Math.abs(after - old) / old > BIG_PRICE_CHANGE;
        r.changes.push({ what: `Listino ${list}`, before: old === undefined ? '—' : money(old), after: after === null ? 'tolto' : money(after), ...(big ? { big } : {}) });
        if (after === null) r.checks.push(`Listino ${list}: nel file è vuoto, il prezzo di ${money(old!)} viene tolto.`);
        else if (big) r.checks.push(`Listino ${list}: da ${money(old!)} a ${money(after)}, varia più del ${BIG_PRICE_CHANGE * 100}%.`);
      }
      const unit = tsUnitText(unitText);
      if (vat !== undefined && vat !== (product.vatRate ?? undefined)) r.changes.push({ what: 'IVA', before: product.vatRate == null ? '—' : percentText(product.vatRate), after: percentText(vat) });
      if (unit !== product.tsUnit) r.changes.push({ what: 'Unità TeamSystem', before: product.tsUnit ?? '—', after: unit });
      const lists: PriceLists = {}; for (const list of mappedLists) lists[list] = r.prices[list] ?? null;
      r.send = { productId: product.id, lists, ...(vat !== undefined ? { vatRate: vat } : {}), tsUnit: unit };
      r.status = r.changes.length ? 'cambiato' : 'uguale';
      continue;
    }
    if (r.problems.length) { r.status = 'da-sistemare'; continue; }
    r.status = 'nuovo';
    // Articolo nuovo: si crea solo se è a cartoni (1 cartone = 1 unità) oppure il file dice i pezzi per cartone.
    const upb = parsePercent(col(cells, 'unitsPerBox')).value;
    const cartons = sameUnit(unitText, 'crt');
    if (!name) r.createProblem = 'Manca la descrizione: crealo dalla scheda dell’articolo.';
    else if (!cartons && !(upb !== null && Number.isSafeInteger(upb) && upb > 0)) r.createProblem = `Unità ${unitText}: servono i pezzi per cartone, crealo dalla scheda dell’articolo.`;
    else {
      const prices: PriceLists = {}; for (const list of mappedLists) if (r.prices[list] !== null && r.prices[list] !== undefined) prices[list] = r.prices[list];
      r.create = { code, name, kind: 'finished', unit: cartons ? 'CRT' : unitText.toUpperCase(), unitsPerBox: cartons ? 1 : upb!, minStock: 0, ...(Object.keys(prices).length ? { priceLists: prices } : {}), ...(vat !== undefined ? { vatRate: vat } : {}), tsUnit: tsUnitText(unitText) };
    }
  }
  const inFile = new Set(rows.map(r => r.code));
  const spariti = state.products.filter(p => !inFile.has(p.code.toUpperCase()) && Object.keys(productPriceLists(p)).length > 0).map(p => ({ code: p.code, name: p.name }));
  const count = (s: ArticleStatus) => rows.filter(r => r.status === s).length;
  const cambiati = count('cambiato'), uguali = count('uguale');
  const matched = cambiati + uguali;
  const bigPrices = rows.filter(r => r.status === 'cambiato').reduce((sum, r) => sum + r.changes.filter(c => c.big).length, 0);
  const removed = rows.filter(r => r.status === 'cambiato').reduce((sum, r) => sum + r.changes.filter(c => c.after === 'tolto').length, 0);
  const reasons: string[] = [];
  if (matched && cambiati / matched > BIG_ROWS_SHARE) reasons.push(`cambiano ${cambiati} articoli su ${matched} (${Math.round(cambiati / matched * 100)}%)`);
  if (bigPrices) reasons.push(`${bigPrices === 1 ? '1 prezzo varia' : `${bigPrices} prezzi variano`} più del ${BIG_PRICE_CHANGE * 100}%${removed ? `, di cui ${removed === 1 ? '1 tolto' : `${removed} tolti`}` : ''}`);
  const warnings = [...table.warnings];
  if (numericCodes) warnings.push(`${numericCodes} ${numericCodes === 1 ? 'codice scritto' : 'codici scritti'} come numero: se in TeamSystem hanno zeri iniziali, Excel li ha tolti e quegli articoli risultano «nuovi».`);
  if (!mappedLists.length) warnings.push('Nessuna colonna di prezzo scelta: si aggiornano solo IVA e unità di misura.');
  for (const { file, ours, n } of [...unitPairs.values()].sort((a, b) => b.n - a.n)) warnings.push(unitPairText(file, ours, n));
  return {
    rows, spariti, mappedLists, warnings,
    counts: { nuovi: count('nuovo'), cambiati, uguali, daSistemare: count('da-sistemare'), daControllare: rows.filter(r => r.status !== 'da-sistemare' && r.checks.length > 0).length, spariti: spariti.length },
    second: { needed: reasons.length > 0, changedRows: cambiati, matchedRows: matched, bigPrices, removed, reasons },
  };
}

/**
 * Spiegazione di una coppia di unità diverse (UM vere di TeamSystem: pz, kg, CR, cn, nr, CA…). Il gestionale riconosce
 * da solo solo le scritte sicure della stessa unità (sameUnit in lib/domain.ts); le altre le decide Teo.
 */
export function unitPairText(file: string, ours: string, n: number): string {
  return `Unità «${file}» nel file e «${ours}» nel gestionale: ${n === 1 ? '1 articolo resta' : `${n} articoli restano`} da sistemare. Il gestionale non sa se sono la stessa cosa: correggi l’unità in TeamSystem o nella scheda dell’articolo, oppure chiedi di trattarle come uguali.`;
}

/**
 * Azione da mandare con «Conferma»: righe cambiate e uguali, più gli articoli nuovi scelti con la spunta. Le righe da
 * sistemare vanno nell'elenco «da sistemare» del catalogo (toFix), che resta visibile dopo l'importazione.
 */
export function priceAction(plan: ArticlePlan, newCodes: ReadonlySet<string>, updatedAt: string): Extract<Action, { type: 'catalog.prices' }> | null {
  const rows = plan.rows.filter(r => r.send && (r.status === 'cambiato' || r.status === 'uguale')).map(r => r.send!);
  const create = plan.rows.filter(r => r.status === 'nuovo' && r.create && newCodes.has(r.code)).map(r => r.create!);
  if (!rows.length && !create.length) return null;
  const toFix = plan.rows.filter(r => r.status === 'da-sistemare').slice(0, PRICE_TO_FIX_MAX)
    .map(r => ({ row: r.row, code: r.code.slice(0, 80), ...(r.name ? { name: r.name.slice(0, 160) } : {}), text: cut(r.problems.join(' '), 400) }));
  return { type: 'catalog.prices', updatedAt, rows, ...(create.length ? { create } : {}), ...(toFix.length ? { toFix } : {}) };
}
const cut = (text: string, max: number) => text.length <= max ? text : text.slice(0, max - 1) + '…';

export type CustomerStatus = 'cambiato' | 'uguale' | 'non-in-anagrafica' | 'da-sistemare';
export type CustomerRow = {
  row: number; code: string; name: string; status: CustomerStatus; customerId?: string;
  problems: string[]; checks: string[];
  /** Come si legge il listino: testi del file, listino che userà il gestionale e da dove viene. */
  articolo: string; generale: string; effective?: number; from?: TsListSource;
  /** Listino da salvare (null = nessuno in TeamSystem; assente = resta quello salvato). */
  priceList?: number | null; discounts?: number[] | null;
  before: { priceList?: number; discounts?: number[] };
  /** Listino articolo e listino generale indicano due numeri diversi. */
  mismatch?: true;
  send?: CustomerPriceRow;
};
export type CustomerPlan = {
  rows: CustomerRow[];
  counts: { cambiati: number; uguali: number; nonInAnagrafica: number; daSistemare: number; daControllare: number; diversi: number };
  /** Nomi di «Listino articolo» che non sono fra i nomi delle impostazioni, con quanti clienti li usano. */
  unknownNames: { name: string; customers: number }[];
  warnings: string[];
};

/** Numero di listino scritto come «3», «03», «Listino 3». */
function listNumber(text: string): number | undefined { const m = /^(?:listino\s*)?0*(\d{1,2})$/i.exec(text.trim()); return m ? Number(m[1]) : undefined; }

/**
 * Anteprima del listino dei clienti (fascicolo 14/12, ore 13:30; correzioni v4.1, punto 6): per i clienti già in
 * anagrafica il listino è «Listino articolo» (nome → numero con le impostazioni), altrimenti «Listino generale»,
 * altrimenti nessuno (vale il predefinito). Listini senza prezzi (1) o fuori da 1-8 (9) sono «da controllare».
 * Gli sconti % si copiano solo per mostrarli. I clienti che non sono in anagrafica si contano e basta.
 */
export function diffCustomerLists(state: State, table: ImportTable, mapping: Mapping): CustomerPlan {
  const col = (cells: unknown[], field: CustomerTsField) => (mapping[field] === undefined ? undefined : cells[mapping[field]!]);
  const names = state.carichi?.priceListNames ?? {};
  const defaultList = defaultPriceList(state);
  const listsWithPrices = new Set<number>();
  for (const p of state.products) for (const key of Object.keys(productPriceLists(p))) listsWithPrices.add(Number(key));
  const listMapped = mapping.listArticolo !== undefined || mapping.listGenerale !== undefined;
  const discountFields = (['sconto1', 'sconto2', 'sconto3'] as const).filter(f => mapping[f] !== undefined);
  const byCode = new Map((state.customers ?? []).map(c => [c.code.toUpperCase(), c]));
  const codeOf = (cells: unknown[]) => cellText(col(cells, 'code')).text.split('/')[0].trim().toUpperCase();
  const codeCount = new Map<string, number>();
  for (const { cells } of table.rows) { const code = codeOf(cells); if (code) codeCount.set(code, (codeCount.get(code) ?? 0) + 1); }
  const unknown = new Map<string, number>();
  const rows: CustomerRow[] = [];
  for (const { n, cells } of table.rows) {
    const code = codeOf(cells);
    const articolo = cellText(col(cells, 'listArticolo')).text; const generale = cellText(col(cells, 'listGenerale')).text;
    const customer = code ? byCode.get(code) : undefined;
    const r: CustomerRow = { row: n, code, name: customer?.name ?? cellText(col(cells, 'name')).text, status: 'uguale', problems: [], checks: [], articolo, generale, before: { ...(customer?.priceList !== undefined ? { priceList: customer.priceList } : {}), ...(customer?.discounts ? { discounts: customer.discounts } : {}) } };
    rows.push(r);
    if (!code) { r.problems.push('Manca il codice del cliente.'); r.status = 'da-sistemare'; continue; }
    if ((codeCount.get(code) ?? 0) > 1) { r.problems.push(`Il codice ${code} compare ${codeCount.get(code)} volte nel file.`); r.status = 'da-sistemare'; continue; }
    if (!customer) { r.status = 'non-in-anagrafica'; continue; }
    r.customerId = customer.id;
    const send: CustomerPriceRow = { customerId: customer.id };
    if (listMapped) {
      const tsList = tsCustomerPriceList({ articolo, generale }, { names, defaultList, listsWithPrices });
      r.effective = tsList.list; r.from = tsList.from;
      if (tsList.check && tsList.note) r.checks.push(tsList.note);
      const byName = (text: string) => { const wanted = text.toLocaleLowerCase('it'); const key = PRICE_LISTS.find(k => names[k]?.trim().toLocaleLowerCase('it') === wanted); return key ? Number(key) : undefined; };
      const fromArticolo = articolo ? listNumber(articolo) ?? byName(articolo) : undefined;
      const fromGenerale = generale ? listNumber(generale) : undefined;
      if (articolo && fromArticolo === undefined && listNumber(articolo) === undefined) unknown.set(articolo, (unknown.get(articolo) ?? 0) + 1);
      if (fromArticolo !== undefined && fromGenerale !== undefined && fromArticolo !== fromGenerale) { r.mismatch = true; r.checks.push(`Listino articolo ${fromArticolo} e listino generale ${fromGenerale} sono diversi: si usa il listino articolo.`); }
      // Si salva il numero di TeamSystem se è da 1 a 8 (anche senza prezzi: gli ordini lo segnano «da controllare»).
      const chosen = fromArticolo ?? fromGenerale;
      if (chosen !== undefined && chosen >= 1 && chosen <= 8) r.priceList = chosen;
      else if (chosen !== undefined) r.checks.push(`Il listino ${chosen} non esiste nel gestionale: il listino del cliente non cambia.`);
      else if (!articolo && !generale) {
        r.priceList = null;
        if (customer.priceList !== undefined) { r.checks.push(`In TeamSystem senza listino; nel gestionale ha il listino ${customer.priceList}: resta ${customer.priceList}.`); r.priceList = undefined; }
      }
      if (r.priceList !== undefined && r.priceList !== (customer.priceList ?? null)) send.priceList = r.priceList;
    }
    if (discountFields.length) {
      const values: number[] = []; let bad = '';
      for (const f of discountFields) {
        const v = parsePercent(col(cells, f));
        if (v.error || (v.value !== null && (v.value > 100 || Math.abs(v.value * 100 - Math.round(v.value * 100)) > 1e-6))) { bad = cellText(col(cells, f)).text; continue; }
        if (v.value) values.push(v.value);
      }
      if (bad) r.checks.push(`Sconto «${bad}» non valido (da 0 a 100): gli sconti di questo cliente non si importano. Controllalo in TeamSystem.`);
      else {
        r.discounts = values.slice(0, CUSTOMER_DISCOUNTS_MAX);
        if (JSON.stringify(r.discounts) !== JSON.stringify(customer.discounts ?? [])) send.discounts = r.discounts.length ? r.discounts : null;
      }
    }
    if (send.priceList !== undefined || send.discounts !== undefined) { r.send = send; r.status = 'cambiato'; }
  }
  const count = (s: CustomerStatus) => rows.filter(r => r.status === s).length;
  const warnings = [...table.warnings];
  if (!listMapped && !discountFields.length) warnings.push('Nessuna colonna di listino o di sconto scelta: non c’è niente da importare.');
  return {
    rows, warnings,
    unknownNames: [...unknown].map(([name, customers]) => ({ name, customers })).sort((a, b) => b.customers - a.customers),
    counts: { cambiati: count('cambiato'), uguali: count('uguale'), nonInAnagrafica: count('non-in-anagrafica'), daSistemare: count('da-sistemare'), daControllare: rows.filter(r => r.customerId && r.checks.length > 0).length, diversi: rows.filter(r => r.mismatch).length },
  };
}
/** Azione da mandare con «Conferma» per i clienti: solo quelli cambiati. */
export function customerPricesAction(plan: CustomerPlan, file: string): Extract<Action, { type: 'customer.prices' }> | null {
  const rows = plan.rows.filter(r => r.status === 'cambiato' && r.send).map(r => r.send!);
  return rows.length ? { type: 'customer.prices', file: file.slice(0, 160) || 'listino clienti', rows } : null;
}

/** Giorni fra due date AAAA-MM-GG. */
export function daysBetween(from: string, to: string): number { return Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 86_400_000); }
/**
 * Stato del prezzo di un articolo nella scheda: «aggiornato al», «non aggiornato» (non era nell'ultima importazione),
 * «vecchio» (più di 30 giorni).
 */
export function priceFreshness(state: Pick<State, 'priceListUpdatedAt'>, product: { pricesAt?: string }, today: string): { at?: string; stale: boolean; old: boolean; days?: number } {
  const at = product.pricesAt;
  if (!at) return { stale: Boolean(state.priceListUpdatedAt), old: false };
  const days = daysBetween(at, today);
  return { at, days, stale: Boolean(state.priceListUpdatedAt && at < state.priceListUpdatedAt), old: days > PRICE_LIST_OLD_DAYS };
}
