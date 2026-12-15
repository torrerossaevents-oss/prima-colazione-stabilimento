/**
 * Dati per TeamSystem Azienda Cloud dalle bozze della bolla (lib/bolla.ts): la scheda con «Copia» e «Copia tutto», il CSV
 * generico per l'amministrazione (uno per uscita e uno per giorno) e i nomi dei file. Il numero e la data del documento
 * li dà TeamSystem: qui non ci sono. Calcolo puro: nessuna libreria, niente orologio.
 */
import { orderRows, type BollaDraft, type BollaRow } from './bolla.ts';
import { activeOrder, type LinePrice, type State } from './domain.ts';
import { carriedOnExits } from './lot-recall.ts';
import { shipmentViews, type ShipmentView } from './shipments.ts';
import { TS_SCHEDA } from './ts-scheda-ordine.ts';

/** Voci della scheda. */
export type VoceKey = 'tipo' | 'codiceCliente' | 'ragioneSociale' | 'partitaIva' | 'codiceFiscale' | 'sede' | 'destinazione' | 'causale' | 'porto' | 'trasporto' | 'vettore' | 'dataTrasporto' | 'aspetto' | 'colli' | 'epal' | 'oda' | 'annotazioni';

export const TS_VOCI_NOMI: Record<VoceKey, string> = {
  tipo: 'Tipo di documento', codiceCliente: 'Codice cliente', ragioneSociale: 'Ragione sociale', partitaIva: 'Partita IVA', codiceFiscale: 'Codice fiscale',
  sede: 'Sede legale', destinazione: 'Destinazione', causale: 'Causale del trasporto', porto: 'Porto', trasporto: 'Trasporto a cura del',
  vettore: 'Vettore o mezzo', dataTrasporto: 'Data del trasporto', aspetto: 'Aspetto dei beni', colli: 'Colli', epal: 'Pedane EPAL',
  oda: 'Rif. ordine del cliente (OdA)', annotazioni: 'Annotazioni',
};

/**
 * Ordine delle voci in «Copia tutto»: quello dell'elenco unico TS_SCHEDA (lib/ts-scheda-ordine.ts), come la maschera
 * FATTRA di TeamSystem. Per cambiare l'ordine si sposta la riga là, non qui.
 */
export const TS_VOCI_ORDINE: VoceKey[] = TS_SCHEDA.map(c => c.voce).filter((v): v is VoceKey => v in TS_VOCI_NOMI);

/** Porto: da confermare con l'amministrazione (come lo scrive oggi sui DDT fatti a mano). */
export const TS_PORTO: Record<BollaDraft['delivery'], string> = { noi: 'Franco', ritira: 'Franco partenza' };

/** Voci delle righe da copiare, nell'ordine di TS_SCHEDA. */
const TS_RIGHE_VOCI = TS_SCHEDA.filter(c => c.sezione === 'righe' && c.fonte === 'copia');
/** Colonne delle righe nella scheda e in «Copia tutto» (le scritte di TS_SCHEDA). */
export const TS_RIGHE_COLONNE: readonly string[] = TS_RIGHE_VOCI.map(c => c.campo);

export type VoceScheda = { key: VoceKey; label: string; value: string };

const dmy = (day: string) => day ? day.split('-').reverse().join('/') : '';
const nf = (v: number) => new Intl.NumberFormat('it-IT', { maximumFractionDigits: 3 }).format(v);

/** Quantità della riga: i cartoni («54 CRT»); con un'altra unità anche la quantità vera. */
export function rowQuantity(r: BollaRow): string {
  return r.unit === 'CRT' ? `${nf(r.quantity)} CRT` : `${nf(r.quantity)} ${r.unit} (${nf(r.cartons)} CRT)`;
}
/**
 * Quantità da incollare in TeamSystem: solo il numero, nell'unità dell'articolo (CRT, pz, kg…), con la virgola dei
 * decimali e senza il punto delle migliaia («1200», «12,5»). Mai i cartoni al posto dei pezzi o dei kg (osservatore, 14/12).
 */
export function rowQuantityNumber(r: Pick<BollaRow, 'quantity'>): string {
  return String(r.quantity).replace('.', ',');
}
/** Valore di una voce delle righe; '' per le voci che il gestionale non conosce (prezzo, IVA). */
export function rowValue(r: BollaRow, voce: string): string {
  switch (voce) {
    case 'codiceArticolo': return r.code;
    case 'descrizione': return r.description;
    case 'quantita': return rowQuantity(r);
    case 'lotto': return r.lot;
    case 'tmc': return dmy(r.expiry);
    default: return '';
  }
}
/** I valori di una riga nell'ordine di TS_RIGHE_COLONNE. */
export function rowValues(r: BollaRow): string[] {
  return TS_RIGHE_VOCI.map(c => rowValue(r, c.voce));
}

/** Voci della scheda di una bozza, nell'ordine di TS_VOCI_ORDINE; valore vuoto = non c'è (niente da copiare). */
export function schedaVoci(d: BollaDraft): VoceScheda[] {
  const c = d.customer;
  const sede = [c.address, [c.cap, c.city].filter(Boolean).join(' '), c.province].filter(Boolean).join(', ');
  const vettore = d.delivery === 'ritira'
    ? `Destinatario${d.plate ? ` · targa ${d.plate}` : ''}`
    : `Mittente${d.vehicleName ? ` – ${d.vehicleName}` : ''}${d.plate ? ` · ${d.plate}` : ''}${d.driver ? ` · ${d.driver}` : ''}`;
  const epal = d.epalOut !== undefined ? `Consegnate ${d.epalOut}` : `${d.pallets} da consegnare (le rese si contano alla consegna)`;
  const values: Record<VoceKey, string> = {
    tipo: d.kindName, codiceCliente: c.code ?? '', ragioneSociale: c.name, partitaIva: c.vatNumber ?? '', codiceFiscale: c.taxCode ?? '', sede,
    destinazione: d.delivery === 'ritira' ? 'Ritira il cliente' : d.destination ?? '', causale: d.transportReason, porto: TS_PORTO[d.delivery],
    trasporto: d.carrier, vettore, dataTrasporto: dmy(d.transportDay), aspetto: d.appearance, colli: String(d.pieces), epal,
    oda: d.customerRef ? `${d.customerRef.number}${d.customerRef.date ? ` del ${dmy(d.customerRef.date)}` : ''}` : '', annotazioni: d.footNotes,
  };
  return TS_VOCI_ORDINE.map(key => ({ key, label: TS_VOCI_NOMI[key], value: values[key] }));
}

/** «Copia tutto»: le voci con un valore, una per riga, poi le righe del documento. */
export function copiaTutto(d: BollaDraft): string {
  const head = schedaVoci(d).filter(v => v.value).map(v => `${v.label}: ${v.value}`);
  const rows = d.rows.map((r, i) => `${i + 1}. ${TS_RIGHE_COLONNE.map((col, k) => `${col} ${rowValues(r)[k] || '—'}`).join(' · ')}`);
  return [...head, `Righe (${d.rows.length}):`, ...rows].join('\n');
}

/* ---------- Prezzo atteso (PR H, pezzo G4, 14/12/2026) ---------- */

/** Da dove viene una parte riportata: solo per l'avviso interno, mai sul documento (fatto fisso 4). */
export type PrezzoRiporto = { fromOrderId: string; fromCustomerOrderNo?: string; fromDate: string };
/**
 * Parte di una riga della bozza con il suo prezzo congelato (price null = prezzo mancante: cliente scritto a mano, articolo
 * senza prezzo, oppure prezzi tolti al laboratorio). listDate: data del listino da cui viene il prezzo.
 */
export type PrezzoParte = { quantity: number; price: LinePrice | null; listDate?: string; riporto?: PrezzoRiporto };

/** Uscita «di adesso» nel conto dei riporti: dopo tutte quelle già registrate. */
const NOW_EXIT = Number.MAX_SAFE_INTEGER;

/**
 * Prezzi delle righe di una bozza, una lista di parti per riga (stesso ordine di d.rows). Per ogni ordine della bozza
 * conta le righe di quest'uscita (le stesse di bollaDrafts) e applica la regola dei riporti (carriedOnExits, come
 * order.cancel, linePrices e la ricerca): la merce partita copre per prima i riporti, uscita dopo uscita; la parte
 * riportata ha il prezzo dell'ordine di origine (carried.price), il resto il prezzo dell'ordine. Calcolo puro.
 */
export function draftPrices(state: Pick<State, 'orders' | 'lots'>, d: Pick<BollaDraft, 'orderIds' | 'rows'>): PrezzoParte[][] {
  const lotProduct = new Map(state.lots.map(l => [l.id, l.productId]));
  const productOf = (lotId: string) => lotProduct.get(lotId);
  const byLot = new Map<string, PrezzoParte[]>();
  for (const id of d.orderIds) {
    const o = state.orders.find(x => x.id === id); if (!o) continue;
    const sums = new Map<string, number>();
    for (const l of orderRows(o).lines) if (l.quantity > 0) sums.set(l.lotId, (sums.get(l.lotId) ?? 0) + l.quantity);
    const views = shipmentViews(o);
    // Ordine partito: la bozza è la sua ultima uscita, che non va contata due volte.
    const last = Math.max(0, ...views.map(v => v.n));
    const before = activeOrder(o) ? views : views.filter(v => v.n !== last);
    const current: ShipmentView = { n: NOW_EXIT, reference: '', at: '', quantities: [...sums].map(([lotId, quantity]) => ({ lotId, quantity })), corrections: 0, swaps: [] };
    const carried = carriedOnExits(o, productOf, [...before, current]);
    for (const [lotId, quantity] of sums) {
      const productId = productOf(lotId);
      const own = productId ? o.prices?.[productId] ?? null : null;
      const ownDate = own ? own.listDate ?? o.priceDate : undefined;
      const list = byLot.get(lotId) ?? []; byLot.set(lotId, list);
      let rest = quantity;
      for (const c of carried.get(`${NOW_EXIT}|${lotId}`) ?? []) {
        const entry = (o.carried ?? []).find(x => x.carryId === c.carryId);
        const price = entry?.price ?? own;
        const listDate = entry?.price ? entry.price.listDate : ownDate;
        list.push({ quantity: c.quantity, price, ...(price && listDate ? { listDate } : {}), riporto: { fromOrderId: c.fromOrderId, ...(c.fromCustomerOrderNo ? { fromCustomerOrderNo: c.fromCustomerOrderNo } : {}), fromDate: c.fromDate } });
        rest -= c.quantity;
      }
      if (rest > 0) list.push({ quantity: rest, price: own, ...(own && ownDate ? { listDate: ownDate } : {}) });
    }
  }
  return d.rows.map(r => byLot.get(r.lotId) ?? []);
}

const euro = (v: number) => `${new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(v)} €`;
/** «3,20 €» oppure «4,00 €, sconti di listino 10 + 5 %». Sconti del cliente esclusi: li applica TeamSystem. */
export function prezzoText(p: LinePrice): string {
  const sconti = scontiText(p);
  return `${euro(p.unit)}${sconti ? `, ${SCONTI_DI_LISTINO} ${sconti}` : ''}`;
}
/** Due prezzi uguali per il documento: stesso unitario e stessi sconti di listino. */
export const priceKey = (p: LinePrice | null) => p ? `${p.unit}|${(p.discounts ?? []).join('+')}` : '';

/** Oltre questi giorni il listino di un prezzo è vecchio (correzioni v4.1, punto 9): vale per la scheda e per il file BOLSEQ. */
export const PREZZO_VECCHIO_GIORNI = 30;
/**
 * Perché il prezzo di una parte non è sicuro alla data del documento (`day`, giorno del trasporto): 'listino-cliente' se
 * il listino del cliente non ha prezzi ed è stato preso il predefinito (LinePrice.check); 'vecchio' se il listino ha più di
 * 30 giorni. Il prezzo scritto a mano vale sempre. È la regola per cui il file BOLSEQ acceso manda 0 (teamsystem-bolseq.ts).
 */
export function prezzoDubbio(x: Pick<PrezzoParte, 'price' | 'listDate'>, day: string): 'listino-cliente' | 'vecchio' | undefined {
  const p = x.price;
  if (!p || p.source === 'manuale') return undefined;
  if (p.check) return 'listino-cliente';
  if (x.listDate && (Date.parse(day + 'T12:00:00Z') - Date.parse(x.listDate + 'T12:00:00Z')) / 86_400_000 > PREZZO_VECCHIO_GIORNI) return 'vecchio';
  return undefined;
}
/**
 * Segno da mettere accanto al prezzo nella cella (collaudo H, 14/12): l'amministrazione non deve confrontare il prezzo di
 * TeamSystem con un numero sbagliato. Il riporto con il listino vecchio non si segna: vale il prezzo dell'ordine di origine
 * (fatto fisso 3), che la nota del riporto ripete.
 */
function prezzoSegno(x: PrezzoParte, day: string | undefined): string {
  if (!day) return '';
  const dubbio = prezzoDubbio(x, day);
  if (dubbio === 'listino-cliente') return 'da controllare: il listino del cliente non ha prezzi, è quello predefinito';
  if (dubbio === 'vecchio' && !x.riporto) return `da controllare: listino del ${x.listDate!.split('-').slice(1).reverse().join('/')}, più vecchio di ${PREZZO_VECCHIO_GIORNI} giorni`;
  return '';
}

/**
 * Una parte della cella Prezzo: il prezzo da leggere («40 CRT a 4,00 €»), gli sconti di listino se ci sono («10 + 5 %»,
 * dopo la scritta SCONTI_DI_LISTINO; a video in un pezzo solo) e il segno «da controllare: …» (a video sotto, in giallo).
 */
export type PrezzoCella = { testo: string; sconti?: string; segno?: string };
/** Scritta davanti agli sconti di listino, nella cella e in prezzoText. */
export const SCONTI_DI_LISTINO = 'sconti di listino';
/** Gli sconti di listino di un prezzo: «10 + 5 %»; '' senza sconti. */
const scontiText = (p: LinePrice) => p.discounts?.length ? `${p.discounts.map(nf).join(' + ')} %` : '';

/**
 * Prezzo atteso di una riga a parti, una per prezzo diverso: [«3,20 €»] se tutta la riga ha lo stesso prezzo;
 * [«40 CRT a 3,20 €», «50 CRT a 3,40 €»] se ne ha più d'uno (in TeamSystem la riga va divisa); [] se nessuna parte ha un
 * prezzo (resta «da TeamSystem»). Gli sconti di listino «10 + 5 %» restano dentro la loro parte: la scheda non divide più
 * il testo (rifiniture del 15/12). Con `day` (giorno del documento) un prezzo da controllare o di un listino di oltre 30
 * giorni porta il suo segno.
 */
export function rowPriceParts(parts: PrezzoParte[], unit: string, day?: string): PrezzoCella[] {
  if (!parts.some(p => p.price)) return [];
  const groups: { key: string; price: LinePrice | null; quantity: number; segno: string }[] = [];
  for (const p of parts) {
    const segno = p.price ? prezzoSegno(p, day) : '';
    const key = `${priceKey(p.price)}|${segno}`;
    const g = groups.find(x => x.key === key);
    if (g) g.quantity += p.quantity; else groups.push({ key, price: p.price, quantity: p.quantity, segno });
  }
  const cella = (testo: string, price: LinePrice | null, segno: string): PrezzoCella => {
    const sconti = price ? scontiText(price) : '';
    return { testo, ...(sconti ? { sconti } : {}), ...(segno ? { segno } : {}) };
  };
  if (groups.length === 1) return [cella(euro(groups[0].price!.unit), groups[0].price, groups[0].segno)];
  return groups.map(g => cella(`${nf(g.quantity)} ${unit} ${g.price ? `a ${euro(g.price.unit)}` : 'senza prezzo'}`, g.price, g.segno));
}

/**
 * Prezzo atteso di una riga in una frase (rowPriceParts unite da « + », il segno fra parentesi): «3,20 €»;
 * «40 CRT a 3,20 € + 50 CRT a 3,40 €»; «3,20 € (da controllare: listino del 01/10, più vecchio di 30 giorni)»; '' senza prezzi.
 */
export function rowPriceText(parts: PrezzoParte[], unit: string, day?: string): string {
  return rowPriceParts(parts, unit, day).map(c => c.testo + (c.sconti ? `, ${SCONTI_DI_LISTINO} ${c.sconti}` : '') + (c.segno ? ` (${c.segno})` : '')).join(' + ');
}

/**
 * Avviso interno per l'amministrazione, una voce per riporto e articolo di quest'uscita: «Riporto dall'ordine n. 4512
 * del 14/12: X01 40 CRT, prezzo di origine 3,20 €; verifica lo sconto del cliente in TeamSystem.» Solo a schermo, fuori da
 * ogni «Copia», dal CSV e dal file: sul documento va solo quello che parte (fatto fisso 4).
 */
export function carryPriceNotes(d: Pick<BollaDraft, 'rows'>, prezzi: PrezzoParte[][]): string[] {
  const merged = new Map<string, { r: BollaRow; part: PrezzoParte; quantity: number }>();
  d.rows.forEach((r, i) => {
    for (const part of prezzi[i] ?? []) {
      if (!part.riporto) continue;
      const key = `${part.riporto.fromOrderId}|${r.productId}|${priceKey(part.price)}`;
      const seen = merged.get(key);
      if (seen) seen.quantity += part.quantity; else merged.set(key, { r, part, quantity: part.quantity });
    }
  });
  return [...merged.values()].map(({ r, part, quantity }) => {
    const from = part.riporto!;
    const origin = `dall’ordine ${from.fromCustomerOrderNo ? `n. ${from.fromCustomerOrderNo} ` : ''}del ${from.fromDate.split('-').slice(1).reverse().join('/')}`;
    return `Riporto ${origin}: ${r.code} ${nf(quantity)} ${r.unit}, ${part.price ? `prezzo di origine ${prezzoText(part.price)}` : 'prezzo di origine non registrato'}; verifica lo sconto del cliente in TeamSystem.`;
  });
}

/** Riferimento dell'uscita per il CSV: «ORDINE 90B910BE · USCITA 1 · FOGLIO 7KQ3». */
export function uscitaText(d: BollaDraft): string {
  return `ORDINE ${d.orderIds.map(id => id.slice(0, 8).toUpperCase()).join('+')} · USCITA ${d.n}${d.sheetCode ? ` · FOGLIO ${d.sheetCode}` : ''}`;
}

/** Colonne del CSV (mappa 05 §5.2; le colonne nuove sempre in fondo, rif_gestionale per ultima). */
export const TS_CSV_COLONNE = [
  'id_uscita', 'rif_uscita', 'tipo_documento', 'numero_documento', 'data_documento', 'causale_trasporto', 'codice_cliente', 'cod_secondario',
  'ragione_sociale', 'partita_iva', 'codice_fiscale', 'sede_indirizzo', 'sede_cap', 'sede_comune', 'sede_provincia', 'destinazione_nome',
  'destinazione_indirizzo', 'trasporto_a_cura', 'aspetto_beni', 'colli', 'pedane', 'epal_a_rendere', 'peso_lordo_kg', 'note_documento',
  'riga', 'codice_articolo', 'descrizione', 'um', 'quantita', 'cartoni', 'lotto', 'scadenza', 'movimenta_magazzino',
  'porto', 'vettore', 'data_trasporto', 'rif_ordine_cliente', 'data_ordine_cliente', 'rif_gestionale',
] as const;
type Col = (typeof TS_CSV_COLONNE)[number];
const FORMULA = /^[=+\-@\t\r]/;
/** Un testo che comincia con «=», «+», «-» o «@» diventa testo per Excel: apostrofo davanti (anche il CSV delle EPAL). */
export function excelText(value: string): string {
  return FORMULA.test(value) ? `'${value}` : value;
}
/** Testi liberi, lotto e codice articolo: protetti con excelText. Le altre colonne sono codici e date del gestionale. */
const FREE: ReadonlySet<Col> = new Set<Col>(['ragione_sociale', 'sede_indirizzo', 'sede_comune', 'destinazione_indirizzo', 'note_documento', 'descrizione', 'vettore', 'lotto', 'codice_articolo']);
function cell(col: Col, value: string | number): string {
  if (typeof value === 'number') return String(value).replace('.', ',');
  const text = FREE.has(col) ? excelText(value) : value;
  return /[;,"\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV generico per l'amministrazione: una riga per riga del documento, testata ripetuta; «;», CRLF, UTF-8 con BOM. */
export function ddtCsv(drafts: BollaDraft[]): string {
  const lines = [TS_CSV_COLONNE.join(';')];
  for (const d of drafts) {
    const c = d.customer;
    d.rows.forEach((r, i) => {
      const row: Record<Col, string | number> = {
        id_uscita: d.id, rif_uscita: uscitaText(d), tipo_documento: d.kindName, numero_documento: '', data_documento: '', causale_trasporto: d.transportReason,
        codice_cliente: c.code ?? '', cod_secondario: '', ragione_sociale: c.name, partita_iva: c.vatNumber ?? '', codice_fiscale: c.taxCode ?? '',
        sede_indirizzo: c.address ?? '', sede_cap: c.cap ?? '', sede_comune: c.city ?? '', sede_provincia: c.province ?? '', destinazione_nome: '',
        destinazione_indirizzo: d.delivery === 'ritira' ? '' : d.destination ?? '', trasporto_a_cura: d.carrier, aspetto_beni: d.appearance, colli: d.pieces,
        pedane: d.pallets, epal_a_rendere: d.epalOut ?? '', peso_lordo_kg: '', note_documento: d.footNotes,
        riga: i + 1, codice_articolo: r.code, descrizione: r.description, um: r.unit, quantita: r.quantity, cartoni: r.cartons, lotto: r.lot, scadenza: r.expiry,
        movimenta_magazzino: 'N', porto: TS_PORTO[d.delivery], vettore: schedaVoci(d).find(v => v.key === 'vettore')!.value, data_trasporto: d.transportDay,
        rif_ordine_cliente: d.customerRef?.number ?? '', data_ordine_cliente: d.customerRef?.date ?? '', rif_gestionale: d.ref,
      };
      lines.push(TS_CSV_COLONNE.map(col => cell(col, row[col])).join(';'));
    });
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/**
 * Nomi dei file: CSV di un'uscita «prima-colazione-ddt-2026-12-11-8101-U1.csv», CSV del giorno
 * «prima-colazione-ddt-2026-12-11.csv»; in prova «prima-colazione-PROVA-…».
 */
export function exportFileName(what: { draft: BollaDraft } | { day: string }, trial = false): string {
  const head = `prima-colazione-${trial ? 'PROVA-' : ''}ddt-`;
  if ('day' in what) return `${head}${what.day}.csv`;
  const d = what.draft; const code = (d.customer.code ?? 'senza-codice').replace(/[^A-Za-z0-9-]/g, '_');
  return `${head}${d.transportDay}-${code}-U${d.n}.csv`;
}

/** Promemoria sotto «Scarica il file per TeamSystem». */
/** Collaudo giro 1: dove la pagina ricorda l'ultimo file BOLSEQ scaricato (solo in questo browser). */
export const BOLSEQ_LAST_KEY = 'prima-colazione-bolseq-ultimo';
const romeStamp = (iso: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return `il ${p.day}/${p.month}/${p.year} alle ${p.hour}:${p.minute}`;
};
/** «Ultimo file BOLSEQ.TXT scaricato il 11/12/2026 alle 10:32.» («» se non ce n'è uno o la data non si legge). */
export function bolseqLastText(iso: string | null, nomeFile = 'BOLSEQ.TXT'): string {
  return iso && Number.isFinite(Date.parse(iso)) ? `Ultimo file ${nomeFile} scaricato ${romeStamp(iso)}.` : '';
}
/** Domanda prima di scaricare un secondo file: un file vecchio non importato andrebbe perso o importato due volte. */
export function bolseqAgainQuestion(iso: string, nomeFile = 'BOLSEQ.TXT'): string {
  return `Hai già scaricato un file ${nomeFile} ${romeStamp(iso)}. Se non l’hai ancora importato in TeamSystem, importa prima quello: il file nuovo contiene solo le bozze scelte adesso. Scaricare il file nuovo?`;
}
export const TS_IMPASCII_PROMEMORIA = 'In TeamSystem: IMPASCII › Importazione BOLSEQ › Tracciato BOLSEQ-TUTTO. La prima volta Test = Sì. Numerazione automatica, Ricalcolo se prezzo a zero, Gestione documento. Anagrafiche e articoli: non aggiornare. Se l’importazione non va a buon fine, non riscaricare il file: guarda prima la scheda «In TeamSystem».';
