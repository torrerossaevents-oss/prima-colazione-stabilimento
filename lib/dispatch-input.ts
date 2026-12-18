/**
 * Carichi 7/9 · «Registra la partenza» e correzioni dalla scheda dell'ordine (Teo, 11/12/2026: «da li si scarica il
 * magazzino e segna la partenza»; «la temperatura da inserire la puoi togliere»). Calcolo puro, senza letture dal server:
 * - dispatchPrefill: cosa la finestra scrive già (documento emesso, pedane, EPAL, mezzo, autista, fermata);
 * - dispatchAction: il modulo della finestra → order.dispatch con il documento emesso (mai scritto nel modulo);
 * - tsIssueAction: documento emesso scritto a mano dall'amministrazione (riserva quando il file non si usa);
 * - fixAction: correzioni della scheda (documento, lotto preso o partito diverso, rif. del cliente, EPAL, pedane);
 * - exitLoad, palletsFixExits, fixLotPallets, checkPallets: pedane delle finestre «Lotto partito diverso» e «Correggi le
 *   pedane» (flusso completo, F5b): proposta prima del salvataggio e somme controllate con le parole del dominio.
 * Le regole restano nel dominio: qui si raccolgono i campi e si danno gli stessi testi del server.
 */
import { atpStatus, customerRefText, DOC_KIND_NAMES, LOAD_PALLET_KIND_NAMES, vehicleProposal, docReference, docSeriesKey, LOAD_PALLET_KINDS, LOAD_VERSION_MAX, nextShipmentNumber, openOrderLines, orderShipments, type Action, type DocKind, type LoadConfirm, type LoadPallet, type Order, type OrderDocument, type State } from './domain.ts';
import { defaultKind, tsState, type TsState } from './ts-flow.ts';
import { itemsOfOrder, shipmentPalletPlan } from './pallet-config.ts';
import { palletSummaryText } from './pallet-plan.ts';
import { palletSums, swapInPallets } from './pallet-swap.ts';
import type { LoadPalletDraft, LoadSum } from './load-confirm.ts';
/** Avviso «pedane o mezzo diversi da quelli confermati al carico»: lo stesso testo del server (collaudo A+B, difetto 1). */
export { confirmedLoadWarning } from './domain.ts';

/** Il FormData della finestra (o un suo sostituto nelle prove). */
export type Fields = { get(name: string): unknown };
export type IssuedDoc = { kind: DocKind; number: string; date: string };

/** Testo del server (lib/domain.ts, codice 'ts-missing'): la prova dispatch-input controlla che restino uguali. */
export const TS_MISSING_TEXT = 'Manca il documento di TeamSystem: prima l’amministrazione lo emette e registra numero e data (scheda dell’ordine › Altro › Documento emesso in TeamSystem, oppure «TeamSystem»).';
/** «del DDT 128 del 11/12/2026», «della fattura accompagnatoria 45 del 11/12/2026»: l'articolo giusto per tipo (collaudo 4). */
export function issuedOfText(doc: IssuedDoc): string {
  return `${doc.kind === 'DDT' ? 'del DDT' : 'della fattura accompagnatoria'} ${doc.number} del ${doc.date.split('-').reverse().join('/')}`;
}
/** Testo del server (codice 'ts-changed'). */
export function tsChangedText(doc: IssuedDoc): string {
  return `Il pronto è cambiato dopo l’emissione ${issuedOfText(doc)}: l’amministrazione deve correggere il documento in TeamSystem e confermarlo di nuovo.`;
}

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const str = (fd: Fields, k: string) => String(fd.get(k) ?? '').trim();
/** Numero intero scritto nel campo; vuoto = undefined, altro testo = NaN (lo rifiuta il server con il suo messaggio). */
const int = (fd: Fields, k: string): number | undefined => { const v = str(fd, k); return v === '' ? undefined : Number(v); };

/** Righe della merce della finestra: quelle del pronto, oppure (ordini pronti di prima) il residuo. */
export function dispatchLines(order: Order): { lotId: string; quantity: number }[] {
  return order.prepared ? order.prepared.lines.filter(l => l.quantity > 0).map(l => ({ lotId: l.lotId, quantity: l.quantity })) : openOrderLines(order).map(l => ({ lotId: l.lotId, quantity: l.quantity - l.shipped }));
}

export type DispatchPrefill = {
  /** Documento emesso in TeamSystem per quest'uscita, con il pronto di allora; assente = la partenza non si registra. */
  doc?: IssuedDoc;
  reference?: string;
  tsState: TsState;
  /** Perché manca il documento: testo e codice del server. */
  blocked?: { code: 'ts-missing' | 'ts-changed'; text: string };
  /** Ordine già partito con lo stesso documento: pedane, EPAL e mezzo sono registrati lì. */
  sharedWith?: string;
  pallets: number;
  /** «3 pedane (2 intere + 1 mista da 42) · scelte nell'ordine». */
  palletText: string;
  /** «al pronto ne avete contate 4» quando le pedane contate al pronto sono diverse da quelle del piano; assente se uguali o non contate. */
  palletCountText?: string;
  epalOut: number;
  vehicleId?: string;
  driver?: string;
  /**
   * Pedane e mezzo confermati al carico (ultima versione di prepared.loads, collaudo A+B difetto 1): la finestra li propone
   * e avvisa se si scrivono diversi. Assente = pronto senza pedane confermate (pagine di prima).
   */
  confirmed?: { pallets: number; vehicleId?: string; v: number };
  /** «fermata 1 di 3», vuoto senza fermata. */
  stopText: string;
  /** «Market Bianchi · consegniamo noi · Furgone 1 · fermata 1 di 3». */
  headText: string;
  /** Uscite già registrate (per la correzione) e numero della nuova. */
  exits: { n: number; reference: string }[];
  nextN: number;
  /** Il pronto è una correzione di una partenza già registrata: la scelta parte dalla correzione dell'ultima uscita. */
  correctionFirst: boolean;
};

/** Piano delle pedane dell'uscita: scelte nell'ordine se valgono ancora, altrimenti la proposta automatica. */
function exitPallets(state: State, order: Order): { count: number; text: string } {
  const r = shipmentPalletPlan(state, order, itemsOfOrder(state, order, 'pronto'));
  const summary = palletSummaryText(r.plan).replace(/^(\d+ pedan[ae]): (.+)$/, '$1 ($2)');
  const source = r.source === 'scelte' ? 'scelte nell’ordine' : r.stale ? 'proposta automatica: le pedane scelte sono da rifare' : 'proposta automatica';
  return { count: r.plan.count, text: r.plan.count ? `${summary} · ${source}` : 'nessuna pedana' };
}

/** Ultimo autista registrato con quel mezzo (stato operativo), per non riscriverlo ogni giorno. */
function lastDriver(state: State, vehicleId: string): string | undefined {
  let best: { at: string; driver: string } | undefined;
  for (const o of state.orders) for (const d of o.documents) if (d.load?.vehicleId === vehicleId && d.load.driver && (!best || d.at > best.at)) best = { at: d.at, driver: d.load.driver };
  return best?.driver;
}

/** Autisti già usati (datalist della finestra), dal più recente. */
export function knownDrivers(state: State): string[] {
  const seen: { at: string; driver: string }[] = [];
  for (const o of state.orders) for (const d of o.documents) if (d.load?.driver) seen.push({ at: d.at, driver: d.load.driver });
  return [...new Set(seen.sort((a, b) => b.at.localeCompare(a.at)).map(x => x.driver))].slice(0, 30);
}

/** «2 pedane (1 intera + 1 mista) · confermate al carico (v1)». */
function confirmedPalletsText(load: LoadConfirm): string {
  const kinds = new Map<string, number>(); for (const p of load.pallets) kinds.set(LOAD_PALLET_KIND_NAMES[p.k], (kinds.get(LOAD_PALLET_KIND_NAMES[p.k]) ?? 0) + 1);
  const plural: Record<string, string> = { intera: 'intere', resto: 'resti', mista: 'miste' };
  const parts = [...kinds].map(([k, c]) => `${c} ${c === 1 ? k : plural[k] ?? k}`).join(' + ');
  const c = load.pallets.length;
  return `${n(c)} ${c === 1 ? 'pedana' : 'pedane'} (${parts}) · confermate al carico (v${load.v})`;
}

export function dispatchPrefill(state: State, order: Order, today: string): DispatchPrefill {
  const ts = order.ts; const st = tsState(order);
  const nextN = nextShipmentNumber(order);
  let doc: IssuedDoc | undefined; let blocked: DispatchPrefill['blocked'];
  if (st === 'emesso' && ts?.number && ts.date) doc = { kind: ts.kind, number: ts.number, date: ts.date };
  else if (ts?.number && ts.date && ts.n === nextN) blocked = { code: 'ts-changed', text: tsChangedText({ kind: ts.kind, number: ts.number, date: ts.date }) };
  else blocked = { code: 'ts-missing', text: TS_MISSING_TEXT };
  // Stesso documento già partito con un altro ordine (stesso riferimento PC): pedane, EPAL e mezzo sono lì.
  const key = doc ? docSeriesKey(doc.kind, doc.date) : '';
  const sharedWith = doc ? (ts!.orders ?? []).find(id => state.orders.some(o => o.id === id && o.documents.some(d => d.doc?.number === doc!.number && docSeriesKey(d.doc.kind, d.doc.date) === key))) : undefined;
  // Pedane e mezzo confermati al carico (ultima versione): valgono loro, prima del piano e del configuratore.
  const last = order.prepared?.loads?.at(-1);
  const confirmed = last ? { pallets: last.pallets.length, ...(last.vehicleId ? { vehicleId: last.vehicleId } : {}), v: last.v } : undefined;
  const pallets = last ? { count: last.pallets.length, text: confirmedPalletsText(last) } : exitPallets(state, order);
  const count = last ? last.pallets.length : order.prepared?.pallets ?? pallets.count;
  const counted = last ? undefined : order.prepared?.pallets;
  const palletCountText = counted !== undefined && counted !== pallets.count ? `al pronto ne avete ${counted === 1 ? 'contata' : 'contate'} ${n(counted)}` : undefined;
  // Mezzo: quello confermato al carico, poi quello del piano, poi la proposta (un solo camion con l'ATP valido).
  const activeVehicle = (id: string | undefined) => id ? (state.vehicles ?? []).find(v => v.id === id && v.active) : undefined;
  const vehicle = order.delivery === 'ritira' ? undefined : activeVehicle(last?.vehicleId) ?? activeVehicle(order.plan?.vehicleId) ?? activeVehicle(vehicleProposal(state, order, today).vehicleId);
  // Fermata: posizione nel giro di quel mezzo quel giorno (fermate diverse degli ordini aperti).
  let stopText = '';
  if (vehicle && vehicle.id === order.plan?.vehicleId && order.plan?.stop !== undefined) {
    const stops = new Set(state.orders.filter(o => o.status !== 'cancelled' && o.status !== 'dispatched' && o.plan?.day === order.plan!.day && o.plan.vehicleId === vehicle.id && o.plan.stop !== undefined).map(o => o.plan!.stop));
    stopText = `fermata ${order.plan.stop} di ${Math.max(stops.size, order.plan.stop)}`;
  }
  const how = order.delivery === 'ritira' ? 'ritira il cliente' : 'consegniamo noi';
  const where = order.delivery === 'ritira' ? [] : [vehicle ? vehicle.name : 'mezzo da scegliere', ...(stopText ? [stopText] : [])];
  const exits = [...new Map(orderShipments(order).map(sh => [sh.n, { n: sh.n, reference: sh.reference }])).values()];
  return {
    ...(doc ? { doc, reference: docReference(doc) } : {}), tsState: st, ...(blocked ? { blocked } : {}), ...(sharedWith ? { sharedWith } : {}),
    pallets: count, palletText: pallets.text, ...(palletCountText ? { palletCountText } : {}), epalOut: last?.epalOut ?? count,
    ...(vehicle ? { vehicleId: vehicle.id } : {}), ...(last?.driver ? { driver: last.driver } : vehicle && lastDriver(state, vehicle.id) ? { driver: lastDriver(state, vehicle.id) } : {}),
    ...(confirmed ? { confirmed } : {}),
    stopText, headText: [order.customer, how, ...where].join(' · '), exits, nextN,
    correctionFirst: exits.length > 0 && Boolean(order.prepared?.lines.some(l => l.reason === 'correzione')),
  };
}

/** Riga ATP del mezzo scelto: «ATP FRC valido fino al 03/2027», oppure scaduto o senza scadenza (la partenza è rifiutata dal server). */
export function vehicleAtpLine(v: { name: string; atpClass?: string; atpExpiry?: string }, today: string): { text: string; tone: 'ok' | 'warn' | 'stop' } {
  const s = atpStatus(v, today);
  // Senza scadenza la partenza è rifiutata dal server (atp-missing, giro 1).
  if (!v.atpExpiry || s === 'missing') return { text: `${v.name}: scrivi la scadenza dell’ATP di questo mezzo in Configurazione prima di caricare surgelati.`, tone: 'stop' };
  const month = v.atpExpiry.split('-').reverse().join('/');
  if (s === 'expired') return { text: `ATP${v.atpClass ? ' ' + v.atpClass : ''} del ${v.name} scaduto (${month}): con questo mezzo i surgelati non partono.`, tone: 'stop' };
  return { text: `ATP${v.atpClass ? ' ' + v.atpClass : ''} valido fino al ${month}`, tone: s === 'ok' ? 'ok' : 'warn' };
}

/**
 * Modulo della finestra → order.dispatch. Campi: exit ('nuova' o il numero dell'uscita da correggere), qty-{lotId},
 * note, pallets, epalOut, epalIn, time (ora vera di partenza, facoltativa), vehicleId (con «noi»), plate (con «ritira»), driver. Il documento è quello emesso,
 * mai scritto nel modulo; nessuna chiave della temperatura.
 */
export function dispatchAction(fd: Fields, order: Order, state: State, today: string): { action: Extract<Action, { type: 'order.dispatch' }> } | { error: string } {
  const quantities = dispatchLines(order).map(l => ({ lotId: l.lotId, quantity: Number(str(fd, 'qty-' + l.lotId) || 0) })).filter(l => l.quantity !== 0);
  if (!quantities.length) return { error: 'Scrivi le quantità che partono: almeno una riga.' };
  const note = str(fd, 'note');
  const base = { type: 'order.dispatch' as const, orderId: order.id, quantities, ...(note ? { note } : {}) };
  const exit = str(fd, 'exit');
  if (exit && exit !== 'nuova') return { action: { ...base, correctionOf: Number(exit) } };
  const pre = dispatchPrefill(state, order, today);
  if (!pre.doc) return { error: pre.blocked!.text };
  if (pre.sharedWith) return { action: { ...base, doc: pre.doc } };
  const driver = str(fd, 'driver'); const vehicleId = str(fd, 'vehicleId'); const plate = str(fd, 'plate'); const time = str(fd, 'time');
  const load = {
    pallets: int(fd, 'pallets') ?? 0, epalOut: int(fd, 'epalOut') ?? 0, epalIn: int(fd, 'epalIn') ?? 0, ...(time ? { time } : {}),
    ...(order.delivery === 'ritira' ? (plate ? { plate } : {}) : (vehicleId ? { vehicleId } : {})),
    ...(driver ? { driver } : {}),
  };
  return { action: { ...base, doc: pre.doc, load } };
}

/**
 * Riepilogo in una riga sopra «Registra la partenza»: «Partono 30 CRT · 3 pedane · Furgone 1 · DDT 128». goods = totale
 * della merce scritto nella finestra; pallets assente = pedane e mezzo già registrati con un altro ordine dello stesso documento.
 */
export function dispatchSummary(p: { goods: string; pallets?: number | null; vehicle?: string; pickup?: boolean; doc?: IssuedDoc; correctionOf?: number }): string {
  if (p.correctionOf !== undefined) return `Correzione dell’uscita ${p.correctionOf}: partono ${p.goods}`;
  const parts = [`Partono ${p.goods}`];
  // null = campo Pedane vuoto (giro 1): «pedane da scrivere», mai «0 pedane».
  if (p.pallets !== undefined) parts.push(p.pallets === null ? 'pedane da scrivere' : `${n(p.pallets)} ${p.pallets === 1 ? 'pedana' : 'pedane'}`, p.pickup ? 'ritira il cliente' : p.vehicle || 'mezzo da scegliere');
  if (p.doc) parts.push(`${DOC_KIND_NAMES[p.doc.kind]} ${p.doc.number}`);
  return parts.join(' · ');
}

/** «Partenza registrata: DDT 128 del 11/12/2026 · 3 EPAL.» */
export function dispatchMessage(action: Extract<Action, { type: 'order.dispatch' }>, order: Order): string {
  if (action.correctionOf !== undefined) {
    const ref = orderShipments(order).find(sh => sh.n === action.correctionOf)?.reference;
    return `Correzione dell’uscita ${action.correctionOf} registrata${ref ? `: ${ref}` : ''}.`;
  }
  const doc = action.doc?.number ? docReference({ kind: action.doc.kind, number: action.doc.number, date: action.doc.date }) : action.documentRef ?? '';
  return `Partenza registrata: ${doc}${action.load ? ` · ${n(action.load.epalOut)} EPAL` : ''}.`;
}

/** Ordini dello stesso documento in TeamSystem (stesso riferimento PC), pronti: l'ordine per primo. */
export function sameDocumentOrders(state: State, order: Order): string[] {
  const ref = order.ts?.ref;
  return [order.id, ...(ref ? state.orders.filter(o => o.id !== order.id && o.status === 'prepared' && o.ts?.ref === ref).map(o => o.id) : [])];
}

/** Tipo di documento della finestra «Documento emesso in TeamSystem»: quello già passato, altrimenti quello di base. */
export function tsIssueKind(state: State, order: Order): DocKind { return order.ts?.kind ?? defaultKind(state, order); }

/**
 * «Documento emesso in TeamSystem» scritto a mano (amministrazione). Campi: kind, number, date e, se sostituisce un numero
 * già salvato, wrongPrevious = 'si' («Il numero di prima non è di questo ordine»: solo allora il vecchio torna libero); reuse =
 * 'si' («Sì, il DDT … è di questo ordine: usalo qui», revisione del reparto S1: numero rimasto solo fra i numeri usati).
 */
export function tsIssueAction(fd: Fields, order: Order, state: State): { action: Extract<Action, { type: 'ts.issue' }> } | { error: string } {
  const kind = str(fd, 'kind') === 'FA' ? 'FA' : str(fd, 'kind') === 'DDT' ? 'DDT' : tsIssueKind(state, order);
  const number = str(fd, 'number'); const date = str(fd, 'date');
  if (!number) return { error: 'Scrivi il numero che ti ha dato TeamSystem.' };
  if (!date) return { error: 'Scrivi la data del documento.' };
  return { action: { type: 'ts.issue', entries: [{ orderIds: sameDocumentOrders(state, order), kind, number, date, ...(str(fd, 'wrongPrevious') === 'si' ? { wrongPrevious: true } : {}), ...(str(fd, 'reuse') === 'si' ? { reuse: true } : {}) }], source: 'mano' } };
}

export type FixKind = 'tsissue' | 'docfix' | 'swaplot' | 'fixlot' | 'palletsfix' | 'custref' | 'epalrese' | 'epaladjust' | 'failed';
export const FIX_KINDS: readonly FixKind[] = ['tsissue', 'docfix', 'swaplot', 'fixlot', 'palletsfix', 'custref', 'epalrese', 'epaladjust', 'failed'];

/* ----- Pedane delle correzioni (flusso completo, F5b, progetto v4; R1 «le pedane seguono il lotto») ----- */

/** Documenti di un'uscita (come exitDocuments del dominio): la prima registrazione e le sue correzioni. */
function exitDocs(order: Order, n: number): OrderDocument[] {
  const docs = order.documents.filter(d => d.quantities?.length); const shipments = orderShipments(order);
  return docs.filter((_, i) => shipments[i].n === n);
}
/** Documento di TeamSystem dell'uscita (la prima registrazione), quello da correggere dopo un lotto partito diverso. */
export function exitDocOf(order: Order, n: number): IssuedDoc | undefined {
  const d = exitDocs(order, n)[0]?.doc; return d?.number ? { kind: d.kind, number: d.number, date: d.date } : undefined;
}
/** Cartoni per lotto dei documenti dell'uscita, nell'ordine in cui li somma il dominio. */
function wantOf(docs: { quantities: { lotId: string; quantity: number }[] }[]): Map<string, number> {
  const want = new Map<string, number>();
  for (const d of docs) for (const q of d.quantities) want.set(q.lotId, (want.get(q.lotId) ?? 0) + q.quantity);
  return want;
}

/**
 * Pedane di un'uscita da correggere: il pronto in corso (somme = righe pronte) o l'uscita partita (somme = tutti i suoi
 * documenti). nextV = numero della prossima versione; tooMany = la prossima correzione a mano supera la v21 (le versioni
 * nate dalle correzioni del lotto non contano, come nel dominio). Assente = nessuna pedana confermata.
 */
export type ExitLoad = { n: number; departed: boolean; last: LoadConfirm; want: Map<string, number>; nextV: number; tooMany: boolean; reference: string; doc?: IssuedDoc;
  /** L'ultima versione non torna con i lotti (come palletsMismatch del dominio): «da ricontrollare». */
  mismatch: boolean };
const differ = (got: Map<string, number>, want: Map<string, number>) => [...new Set([...want.keys(), ...got.keys()])].some(id => (got.get(id) ?? 0) !== (want.get(id) ?? 0));
export function exitLoad(order: Order, n: number): ExitLoad | undefined {
  if (order.status === 'prepared' && order.prepared?.n === n) {
    const last = order.prepared.loads?.at(-1); if (!last) return undefined;
    const want = new Map<string, number>(); for (const l of order.prepared.lines) if (l.quantity > 0) want.set(l.lotId, l.quantity);
    return { n, departed: false, last, want, nextV: last.v + 1, tooMany: last.v + 1 > LOAD_VERSION_MAX, reference: `pronto dell’uscita ${n}`, mismatch: differ(palletSums(last.pallets), want) };
  }
  const docs = exitDocs(order, n); const last = docs[0]?.prepared?.loads?.at(-1); if (!last) return undefined;
  const doc = exitDocOf(order, n); const want = wantOf(docs);
  return { n, departed: true, last, want, mismatch: differ(palletSums(last.pallets), want), nextV: last.v + 1, tooMany: last.v + 1 - (docs[0].swaps?.length ?? 0) > LOAD_VERSION_MAX, reference: docs[0].reference, ...(doc ? { doc } : {}) };
}
/** Uscite con pedane confermate, per «Correggi le pedane»: quelle partite, poi il pronto in corso. */
export function palletsFixExits(order: Order): ExitLoad[] {
  const ns = [...new Set([...orderShipments(order).map(sh => sh.n), ...(order.status === 'prepared' && order.prepared ? [order.prepared.n] : [])])];
  return ns.map(n => exitLoad(order, n)).filter((x): x is ExitLoad => Boolean(x));
}

/**
 * Lotto partito diverso su un'uscita con pedane: la versione nuova proposta (swapInPallets, la stessa che salva il dominio
 * senza load), le somme che devono tornare dopo la correzione (stessa sottrazione del dominio, documento per documento),
 * se la proposta torna e quali pedane cambiano. Assente = uscita senza pedane (la finestra resta come prima).
 */
export function fixLotPallets(order: Order, n: number, fromLotId: string, toLotId: string, quantity: number): { want: Map<string, number>; proposal: LoadPallet[]; proposalOk: boolean; changed: number[]; last: LoadConfirm } | undefined {
  const docs = exitDocs(order, n); const last = docs[0]?.prepared?.loads?.at(-1); if (!last) return undefined;
  const after = docs.map(d => ({ quantities: d.quantities.map(q => ({ ...q })) }));
  let left = quantity;
  for (const d of after) {
    if (left <= 0) break; const q = d.quantities.find(x => x.lotId === fromLotId); if (!q) continue; const take = Math.min(left, q.quantity);
    q.quantity -= take; left -= take; d.quantities = d.quantities.filter(x => x.quantity > 0);
    const t = d.quantities.find(x => x.lotId === toLotId); if (t) t.quantity += take; else d.quantities.push({ lotId: toLotId, quantity: take });
  }
  const want = wantOf(after);
  const proposal = swapInPallets(last.pallets, fromLotId, toLotId, quantity);
  const proposalOk = !differ(palletSums(proposal), want);
  const changed = proposal.map((p, i) => JSON.stringify(p) === JSON.stringify(last.pallets[i]) ? -1 : i).filter(i => i >= 0);
  return { want, proposal, proposalOk, changed, last };
}

/** Frase delle somme sbagliate: la stessa del dominio (confirmLoad), prima o dopo la partenza. */
export const palletSumsText = (departed: boolean, diffs: string[]) => `Le pedane non tornano con ${departed ? 'i lotti partiti' : 'il carico confermato'}: ${diffs.join('; ')}.`;
const wholeQ = (text: string) => { const t = text.trim(); return /^\d{1,5}$/.test(t) && Number(t) <= 99_999 ? Number(t) : NaN; };

/**
 * Pedane scritte a mano → pedane da mandare e problemi (vuoto = si può salvare). Stessi controlli del dominio, detti
 * prima: righe complete, cartoni interi, lotto una volta per pedana, somme per lotto uguali a want.
 */
export function checkPallets(state: Pick<State, 'lots'>, draft: LoadPalletDraft[], want: Map<string, number>, departed: boolean): { pallets: LoadPallet[]; sums: LoadSum[]; problems: string[] } {
  const code = (lotId: string) => state.lots.find(l => l.id === lotId)?.code ?? '(lotto archiviato)';
  const problems: string[] = []; const pallets: LoadPallet[] = [];
  if (!draft.length) problems.push('Scrivi almeno una pedana.');
  if (draft.length > 99) problems.push('Pedane: da 1 a 99.');
  draft.forEach((p, i) => {
    const where = `P${i + 1}`; const r: [string, number][] = [];
    if (!LOAD_PALLET_KINDS.includes(p.k)) problems.push(`${where}: scegli intera, resto o mista.`);
    if (!p.r.length) problems.push(`${where} è vuota: scrivi un lotto oppure togli la pedana.`);
    if (p.r.length > 50) problems.push(`${where}: al massimo 50 lotti.`);
    for (const row of p.r) {
      if (!row.lotId) { problems.push(`${where}: scegli il lotto.`); continue; }
      const q = wholeQ(row.q);
      if (!Number.isFinite(q) || q < 1) { problems.push(`${where}: scrivi i cartoni del lotto ${code(row.lotId)}.`); continue; }
      if (r.some(x => x[0] === row.lotId)) { problems.push(`${where}: lotto ${code(row.lotId)} scritto due volte, scrivilo una volta sola.`); continue; }
      r.push([row.lotId, q]);
    }
    pallets.push({ k: p.k, r });
  });
  const got = palletSums(pallets);
  const sums: LoadSum[] = [...new Set([...want.keys(), ...got.keys()])].map(lotId => ({ lotId, code: code(lotId), got: got.get(lotId) ?? 0, want: want.get(lotId) ?? 0 }));
  const diffs = sums.filter(x => x.got !== x.want);
  if (!problems.length && diffs.length) problems.push(palletSumsText(departed, diffs.map(x => `${x.code} ${x.got} invece di ${x.want}`)));
  return { pallets, sums, problems };
}

/** Campo nascosto «load» della finestra: le pedane scritte a mano (JSON). Vuoto = come proposto. */
function loadField(fd: Fields): { pallets: LoadPallet[] } | { error: string } | undefined {
  const raw = str(fd, 'load'); if (!raw) return undefined;
  try {
    const x = JSON.parse(raw) as { pallets?: unknown };
    if (!x || !Array.isArray(x.pallets)) throw new Error('forma');
    return { pallets: x.pallets as LoadPallet[] };
  } catch { return { error: 'Pedane non leggibili: ricarica la pagina e riscrivile.' }; }
}
const tsReminder = (doc?: IssuedDoc) => doc ? ` Ricordati di correggere il documento in TeamSystem: ${docReference(doc)}.` : '';

/**
 * Finestre della scheda dell'ordine → azione. id = ordine (cliente per le EPAL). Nomi dei campi:
 * docfix: exit, kind, number, date, reason, responsible, wrongPrevious ('si': il numero di prima torna libero), reuse ('si':
 *   «Sì, il DDT … è di questo ordine: usalo qui», numero tolto da un'altra uscita senza casella, collaudo 7);
 * swaplot: fromLotId, toLotId, quantity, reason, restSame ('si': il resto della riga spuntata è davvero del lotto scritto);
 * fixlot: exit, fromLotId, toLotId, quantity, reason, responsible, load (pedane scritte a mano, JSON), loadError;
 * palletsfix: exit, reason, load, loadError; custref: refNumber, refDate;
 * epalrese: quantity, note; epaladjust: epalKind ('iniziale' | 'rettifica'), direction ('piu' | 'meno'), quantity, reason, responsible;
 * failed (consegna non riuscita, giro 1): exit, reason, epalBack ('si').
 */
export function fixAction(kind: FixKind, fd: Fields, id: string, state: State): { action: Action; message: string } | { error: string } {
  const o = state.orders.find(x => x.id === id);
  if (!o && kind !== 'epalrese' && kind !== 'epaladjust') return { error: 'Ordine non trovato: ricarica la pagina.' };
  switch (kind) {
    case 'tsissue': {
      const r = tsIssueAction(fd, o!, state); if ('error' in r) return r;
      const e = r.action.entries[0]; const number = e.number.trim();
      return { action: r.action, message: `Documento registrato: ${e.kind === 'FA' ? 'Fattura accompagnatoria' : 'DDT'} ${number} del ${e.date.split('-').reverse().join('/')}` };
    }
    case 'docfix': {
      const docKind: DocKind = str(fd, 'kind') === 'FA' ? 'FA' : 'DDT';
      return { action: { type: 'order.docFix', orderId: o!.id, n: Number(str(fd, 'exit')), doc: { kind: docKind, number: str(fd, 'number'), date: str(fd, 'date') }, reason: str(fd, 'reason'), responsible: str(fd, 'responsible'), ...(str(fd, 'wrongPrevious') === 'si' ? { wrongPrevious: true } : {}), ...(str(fd, 'reuse') === 'si' ? { reuse: true } : {}) }, message: 'Documento corretto' };
    }
    case 'swaplot': {
      return { action: { type: 'order.swapLot', orderId: o!.id, fromLotId: str(fd, 'fromLotId'), toLotId: str(fd, 'toLotId'), quantity: Number(str(fd, 'quantity')), reason: str(fd, 'reason'), ...(str(fd, 'restSame') === 'si' ? { restSame: true } : {}) }, message: 'Lotto preso diverso registrato nel pronto' };
    }
    case 'fixlot': {
      // F5b: con le pedane scritte a mano il campo «load»; somme sbagliate = loadError, nessuna azione (pulsante spento).
      const blocked = str(fd, 'loadError'); if (blocked) return { error: blocked };
      const load = loadField(fd); if (load && 'error' in load) return load;
      const n = Number(str(fd, 'exit')); const doc = exitDocOf(o!, n);
      return { action: { type: 'order.fixShippedLot', orderId: o!.id, n, fromLotId: str(fd, 'fromLotId'), toLotId: str(fd, 'toLotId'), quantity: Number(str(fd, 'quantity')), reason: str(fd, 'reason'), responsible: str(fd, 'responsible'), ...(load ? { load } : {}) }, message: doc ? `Lotto partito corretto.${tsReminder(doc)}` : 'Lotto partito corretto' };
    }
    case 'palletsfix': {
      // F5b: «Correggi le pedane» (order.palletsFix, solo amministrazione). Mezzo, EPAL e autista restano quelli di prima.
      const blocked = str(fd, 'loadError'); if (blocked) return { error: blocked };
      const load = loadField(fd); if (!load) return { error: 'Scrivi le pedane come sul foglio.' }; if ('error' in load) return load;
      const n = Number(str(fd, 'exit')); const x = exitLoad(o!, n);
      const before = x?.last.pallets.length ?? 0; const after = load.pallets.length;
      const changed = Boolean(x?.departed && before !== after && x.doc);
      // Osservatore, giro 2: a video anche la frase delle EPAL dello storico (lib/domain.ts, order.palletsFix), uscita partita.
      const epal = x?.departed && before !== after ? ` EPAL registrate alla partenza: ${exitDocs(o!, n)[0]?.load?.epalOut ?? 0}. Non cambiano da sole: se sono cambiate anche loro, usa «Rettifica EPAL» (Ordini > Altro).` : '';
      return { action: { type: 'order.palletsFix', orderId: o!.id, n, load, reason: str(fd, 'reason') }, message: `Pedane dell’uscita ${n} corrette${changed ? `: da ${before} a ${after}.${tsReminder(x!.doc)}` : '.'}${epal}` };
    }
    case 'custref': {
      const number = str(fd, 'refNumber'); const date = str(fd, 'refDate');
      return { action: { type: 'order.customerRef', orderId: o!.id, number, ...(number && date ? { date } : {}) }, message: number ? `Rif. ordine del cliente: ${customerRefText({ number, ...(date ? { date } : {}) })}` : 'Rif. ordine del cliente tolto' };
    }
    case 'epalrese': {
      const note = str(fd, 'note');
      return { action: { type: 'epal.return', customerId: id, quantity: Number(str(fd, 'quantity')), ...(note ? { note } : {}) }, message: `EPAL rese registrate: ${str(fd, 'quantity')}` };
    }
    case 'failed': {
      return { action: { type: 'order.failedDelivery', orderId: o!.id, n: Number(str(fd, 'exit')), reason: str(fd, 'reason'), epalBack: str(fd, 'epalBack') === 'si' }, message: 'Consegna non riuscita registrata: merce in quarantena' };
    }
    case 'epaladjust': {
      const epalKind = str(fd, 'epalKind') === 'iniziale' ? 'iniziale' : 'rettifica';
      const q = Number(str(fd, 'quantity'));
      const delta = epalKind === 'rettifica' && str(fd, 'direction') === 'meno' ? -q : q;
      return { action: { type: 'epal.adjust', customerId: id, delta, kind: epalKind, reason: str(fd, 'reason'), responsible: str(fd, 'responsible') }, message: epalKind === 'iniziale' ? 'Saldo EPAL iniziale registrato' : 'Rettifica EPAL registrata' };
    }
  }
}
