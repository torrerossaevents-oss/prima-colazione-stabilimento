/**
 * Avvisi del flusso completo (pezzo F8a del progetto v4; regole di architetto-v2 «Avviso a Teo» e v3 R1).
 * Si calcolano al momento da stato e orologio: niente si salva, niente cambia nello stato.
 *
 * ROSSI (anche nella fascia in cima a ogni pagina e nel titolo della scheda del browser):
 * - «Da scaricare»: numero del documento registrato sull'uscita in corso di un carico confermato, ma il magazzino non è
 *   sceso (lo scarico al numero, F6, si è fermato). Il motivo è quello di unloadBlock. Con lo scarico a mano acceso in
 *   Configurazione (piano B, scelta voluta) non è un'anomalia: nessun avviso, resta «Registra la partenza».
 * - «Da chiarire» da più di 15 minuti (order.unclear, F1).
 * AMBRA (solo in «Da fare adesso»):
 * - «Da chiarire» da 15 minuti o meno;
 * - «Parte più tardi» (F7): catena del freddo da controllare, dal giorno della scelta fino al giorno della partenza
 *   compreso; sparisce con «Non parte più»;
 * - pedane dell'uscita da aggiornare (palletsMismatch, F4b): finché non si correggono;
 * - pedane alla sesta versione o oltre (LOADS_WARN_TEXT): sul pronto in corso, e sull'uscita partita nel giorno
 *   dell'ultima correzione.
 * Prove: tests/flow-alerts.test.ts.
 */
import { docReference, LOADS_WARN_TEXT, notLeftColdText, orderShipments, palletsMismatch, todayRome, unloadBlock, type Order, type OrderDocument, type State } from './domain.ts';
import { UNLOAD_STOPPED_TEXT } from './order-flow.ts';

/** Minuti dopo i quali un «Da chiarire» diventa rosso (architetto-v2: «da più di 15 minuti»). */
export const UNCLEAR_RED_MINUTES = 15;
/** Versione delle pedane da cui compare «Troppe correzioni» (come il dettaglio di order.palletsFix, v6). */
export const LOADS_WARN_FROM = 6;

export type FlowAlertKind = 'scaricare' | 'chiarire' | 'freddo' | 'pedane' | 'versioni';
export type FlowAlert = {
  key: string;
  tone: 'stop' | 'warn';
  kind: FlowAlertKind;
  orderId: string;
  customer: string;
  /** Uscita dell'ordine a cui si riferisce l'avviso. */
  n: number;
  title: string;
  detail: string;
};

const dmy = (day: string) => day.split('-').reverse().join('/');
const shortDay = (day: string) => day.split('-').reverse().slice(0, 2).join('/');

/** «da 16 min», «da 1 h 5 min», oppure «dal 13/12 alle 17:40» se è di un altro giorno. */
export function sinceText(at: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60_000));
  if (todayRome(new Date(now)) !== todayRome(at)) {
    const time = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(at));
    return `dal ${shortDay(todayRome(at))} alle ${time}`;
  }
  if (minutes < 60) return `da ${minutes} min`;
  const h = Math.floor(minutes / 60); const m = minutes % 60;
  return `da ${h} h${m ? ` ${m} min` : ''}`;
}

/** Prima registrazione di ogni uscita partita (quella che porta pedane, late e notLeft), con il numero e i cartoni per lotto di tutta l'uscita. */
function exitFirsts(o: Order): { n: number; doc: OrderDocument; want: Map<string, number> }[] {
  const docs = o.documents.filter(d => d.quantities?.length);
  const out = new Map<number, { n: number; doc: OrderDocument; want: Map<string, number> }>();
  orderShipments(o).forEach((sh, i) => {
    const x = out.get(sh.n) ?? { n: sh.n, doc: docs[i], want: new Map<string, number>() };
    for (const q of sh.quantities) x.want.set(q.lotId, (x.want.get(q.lotId) ?? 0) + q.quantity);
    out.set(sh.n, x);
  });
  return [...out.values()];
}

const exitText = (n: number) => n > 1 ? ` (uscita ${n})` : '';

/**
 * Avvisi del flusso, prima i rossi (in ordine di ordine), poi gli ambra. now = istante in millisecondi; today = oggi a
 * Roma (di base dal now). Puro.
 */
export function flowAlerts(state: State, now: number, today: string = todayRome(new Date(now))): FlowAlert[] {
  const stop: FlowAlert[] = []; const warn: FlowAlert[] = [];
  for (const o of state.orders) {
    const base = { orderId: o.id, customer: o.customer };
    // Numero registrato ma non scaricato: solo l'uscita in corso, carico confermato, scarico al numero acceso. Nel titolo
    // anche il documento, così due ordini fermi dello stesso cliente si distinguono (collaudo C+D, R6).
    const p = o.prepared;
    if (o.status === 'prepared' && p?.confirm && o.ts?.number && o.ts.date && o.ts.n === p.n && state.carichi?.autoUnload === true) {
      const reason = unloadBlock(state, o, today) ?? UNLOAD_STOPPED_TEXT;
      stop.push({ ...base, key: `scaricare:${o.id}`, tone: 'stop', kind: 'scaricare', n: p.n, title: `Da scaricare: ${o.customer} · ${o.ts.kind === 'DDT' ? 'DDT' : 'fattura'} ${o.ts.number}${exitText(p.n)}`, detail: `${docReference({ kind: o.ts.kind, number: o.ts.number, date: o.ts.date })} registrato, il magazzino non è sceso. ${reason}` });
    }
    // «Da chiarire» (solo su ordini prenotati o parziali): rosso da più di 15 minuti.
    if (o.unclear && (o.status === 'reserved' || o.status === 'partial')) {
      const minutes = (now - Date.parse(o.unclear.at)) / 60_000;
      const red = minutes > UNCLEAR_RED_MINUTES;
      const n = orderShipments(o).reduce((m, sh) => Math.max(m, sh.n), 0) + 1;
      const row = o.unclear.row ? `Riga R${o.unclear.row}: ` : '';
      const alert: FlowAlert = { ...base, key: `chiarire:${o.id}`, tone: red ? 'stop' : 'warn', kind: 'chiarire', n, title: `Da chiarire ${sinceText(o.unclear.at, now)}: ${o.customer}${exitText(n)}`, detail: `${row}${o.unclear.note}. Il carico non si conferma e il documento non si fa finché non è chiarito.${red ? '' : ` Dopo ${UNCLEAR_RED_MINUTES} minuti l’avviso diventa rosso.`}` };
      (red ? stop : warn).push(alert);
    }
    // Uscite partite: catena del freddo, pedane da aggiornare, troppe versioni.
    for (const { n, doc, want } of exitFirsts(o)) {
      if (doc.notLeft) continue;
      if (doc.late && today <= doc.late.day) {
        const expiring = [...want.keys()].map(id => state.lots.find(l => l.id === id)).filter(l => l?.expiry && l.expiry < doc.late!.day).map(l => `Il lotto ${l!.code} scade il ${dmy(l!.expiry)}, prima della partenza.`);
        warn.push({ ...base, key: `freddo:${o.id}:${n}`, tone: 'warn', kind: 'freddo', n, title: `Catena del freddo: ${o.customer}${exitText(n)}, parte il ${shortDay(doc.late.day)}`, detail: [`${doc.reference}, ${doc.late.where === 'cella' ? 'merce in cella' : 'merce sul camion'}.`, notLeftColdText(doc.late.where), ...expiring].join(' ') });
      }
      if (palletsMismatch(o, n)) warn.push(pedane(o, n, true));
      const last = doc.prepared?.loads?.at(-1);
      if (last && last.v >= LOADS_WARN_FROM && todayRome(last.at) === today) warn.push(versioni(o, n, last.v));
    }
    // Pronto in corso con le pedane confermate.
    if (o.status === 'prepared' && p?.loads?.length) {
      if (palletsMismatch(o, p.n)) warn.push(pedane(o, p.n, false));
      const last = p.loads.at(-1)!;
      if (last.v >= LOADS_WARN_FROM) warn.push(versioni(o, p.n, last.v));
    }
  }
  return [...stop, ...warn];
}

function pedane(o: Order, n: number, departed: boolean): FlowAlert {
  return { key: `pedane:${o.id}:${n}`, tone: 'warn', kind: 'pedane', orderId: o.id, customer: o.customer, n, title: `Pedane dell’uscita ${n} da aggiornare: ${o.customer}`, detail: `Le pedane salvate non tornano con ${departed ? 'i lotti partiti' : 'il carico confermato'}: riscrivile come sul foglio firmato.` };
}

function versioni(o: Order, n: number, v: number): FlowAlert {
  return { key: `versioni:${o.id}:${n}`, tone: 'warn', kind: 'versioni', orderId: o.id, customer: o.customer, n, title: `Pedane alla versione ${v}: ${o.customer}${exitText(n)}`, detail: `${LOADS_WARN_TEXT} Le versioni di prima sono nello storico.` };
}

/** Parole per il titolo della scheda del browser: «(!) Da chiarire», «(!) Da scaricare», o tutte e due; undefined senza rossi. */
export function flowTitlePrefix(alerts: FlowAlert[]): string | undefined {
  const red = alerts.filter(a => a.tone === 'stop');
  const words = [red.some(a => a.kind === 'chiarire') && 'Da chiarire', red.some(a => a.kind === 'scaricare') && 'Da scaricare'].filter(Boolean);
  return words.length ? `(!) ${words.join(' · ')}` : undefined;
}
