/**
 * Flusso con TeamSystem (decisione di Teo dell'11/12/2026: «il DDT deve passare tutti i dati a teamsystem…
 * l'amministratore fa come revisore e la manda. da li si scarica il magazzino e segna la partenza»).
 * pronto → «Passa a TeamSystem» (ts.send) → l'amministrazione emette → numero e data nel gestionale (ts.issue) → partenza.
 * Calcoli puri: niente orologio (today da fuori), niente stato modificato, nessuna lettura del server.
 */
import { activeOrder, addDays, docReference, docSeriesKey, nextShipmentNumber, orderShipments, orderTsSig, type DocKind, type Order, type State } from './domain.ts';

export type TsState = 'nessuno' | 'passato' | 'emesso' | 'da-rifare' | 'partito';

/** Parole dello stato del documento, per schermate e stampe. */
export const TS_STATE_NAMES: Record<TsState, string> = { nessuno: 'Da passare a TeamSystem', passato: 'In TeamSystem', emesso: 'Documento emesso', 'da-rifare': 'Documento da rifare', partito: 'Partito' };

/**
 * Stato del documento dell'uscita in corso:
 * - 'partito': ordine chiuso con la partenza;
 * - 'emesso': numero e data registrati, pronto uguale a quello dell'emissione;
 * - 'passato': passato a TeamSystem, numero non ancora registrato;
 * - 'da-rifare': il pronto è cambiato dopo il passaggio o l'emissione, oppure il documento è di un'altra uscita;
 * - 'nessuno': niente in TeamSystem per quest'uscita.
 */
export function tsState(order: Order): TsState {
  if (order.status === 'dispatched') return 'partito';
  const ts = order.ts;
  if (!ts || order.status === 'cancelled') return 'nessuno';
  const n = order.prepared?.n ?? nextShipmentNumber(order);
  if (ts.n !== n || (order.status === 'prepared' && orderTsSig(order) !== ts.sig)) return 'da-rifare';
  return ts.number ? 'emesso' : 'passato';
}

/** Riferimento del gestionale nel file per TeamSystem: «PC 90B910BE-1»; con altri ordini nello stesso documento «PC 90B910BE-1+2». */
export function tsRef(orderIds: string[], n: number): string {
  return `PC ${orderIds[0].slice(0, 8).toUpperCase()}-${n}${orderIds.length > 1 ? `+${orderIds.length - 1}` : ''}`;
}

/** Documento di base: DDT con «consegniamo noi»; per chi ritira quello delle impostazioni (di base la fattura accompagnatoria). */
export function defaultKind(state: Pick<State, 'carichi'>, order: Pick<Order, 'delivery'>): DocKind {
  return order.delivery === 'ritira' ? state.carichi?.pickupKind ?? 'FA' : 'DDT';
}

/** Chiave dello stesso documento: cliente, indirizzo (o ritiro) e rif. ordine del cliente (come il server in ts.send). */
export function tsDocumentKey(o: Order): string {
  const who = o.customerId ?? `nome:${o.customer.toLocaleLowerCase('it').trim()}`;
  const where = o.delivery === 'ritira' ? 'ritira' : (o.deliveryAddress ?? o.destination ?? '').toLocaleLowerCase('it').replace(/\s+/g, ' ').replace(/[.,;\s]+$/, '').trim();
  return `${who}|${where}|${o.customerRef?.number ?? ''}`;
}

export type TsGroup = { key: string; kind: DocKind; orderIds: string[]; customer: string };

/**
 * Gruppi per «Passa a TeamSystem»: un documento per cliente + indirizzo (o ritiro) + rif. ordine del cliente + tipo,
 * ordini nell'ordine in cui sono nati (come la bolla). Tipo: quello già passato, altrimenti quello di base.
 */
export function tsGroups(state: Pick<State, 'orders' | 'carichi'>, orderIds: string[]): TsGroup[] {
  const wanted = new Set(orderIds);
  const groups = new Map<string, TsGroup>();
  for (const o of state.orders) {
    if (!wanted.has(o.id)) continue;
    const kind = o.ts?.kind ?? defaultKind(state, o);
    const key = `${tsDocumentKey(o)}|${kind}`;
    const g = groups.get(key) ?? { key, kind, orderIds: [], customer: o.customer };
    g.orderIds.push(o.id); groups.set(key, g);
  }
  return [...groups.values()];
}

export type EveningItem = { orderId: string; customer: string; text: string };
export type EveningCheck = { emessiNonPartiti: EveningItem[]; partitiSenzaDocumento: EveningItem[]; passatiSenzaNumero: EveningItem[]; partitiDiversi: EveningItem[]; riferimentoConEmesso: EveningItem[] };

/** Titoli dei cinque elenchi del controllo di fine giornata, nell'ordine in cui si mostrano. */
export const EVENING_LISTS: { key: keyof EveningCheck; title: string; empty: string }[] = [
  { key: 'emessiNonPartiti', title: 'Documenti emessi, merce non ancora partita', empty: 'Nessun documento emesso in attesa della partenza.' },
  { key: 'partitiSenzaDocumento', title: 'Partenze senza documento di TeamSystem', empty: 'Nessuna partenza senza documento negli ultimi 7 giorni.' },
  { key: 'passatiSenzaNumero', title: 'Passati a TeamSystem, numero non ancora registrato', empty: 'Nessun documento in attesa del numero.' },
  { key: 'partitiDiversi', title: 'Partenze diverse dal documento', empty: 'Nessuna partenza diversa dal pronto.' },
  { key: 'riferimentoConEmesso', title: 'Partenze col riferimento libero mentre c’era un documento emesso', empty: 'Nessuna partenza col riferimento libero e un documento emesso.' },
];

const dmy = (day: string) => day.split('-').reverse().join('/');
const romeDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

/**
 * Controllo di fine giornata dell'amministrazione (giorno day; today = oggi, da fuori):
 * - emessiNonPartiti: documenti emessi in TeamSystem con la merce non ancora partita;
 * - partitiSenzaDocumento: partenze degli ultimi 7 giorni registrate con il solo riferimento libero (pagine di prima);
 * - passatiSenzaNumero: passati a TeamSystem, numero non ancora registrato;
 * - partitiDiversi: partenze del giorno con quantità diverse dal pronto copiato nel documento (il documento va corretto);
 * - riferimentoConEmesso: partenze degli ultimi 7 giorni con il solo riferimento libero mentre per lo stesso documento
 *   (stesso riferimento PC) c'era già un numero emesso in TeamSystem (dati di pagine o codice di prima: oggi il server lo
 *   impedisce). Queste non stanno anche in partitiSenzaDocumento.
 */
export function eveningCheck(state: Pick<State, 'orders' | 'lots' | 'products'>, day: string, today: string): EveningCheck {
  const out: EveningCheck = { emessiNonPartiti: [], partitiSenzaDocumento: [], passatiSenzaNumero: [], partitiDiversi: [], riferimentoConEmesso: [] };
  // Documenti emessi per riferimento PC (anche su ordini già partiti che conservano order.ts), con l'ora dell'emissione.
  const issued = new Map<string, { issuedAt: string; text: string }>();
  for (const o of state.orders) if (o.ts?.number && o.ts.date && o.ts.issuedAt) issued.set(o.ts.ref, { issuedAt: o.ts.issuedAt, text: docReference({ kind: o.ts.kind, number: o.ts.number, date: o.ts.date }) });
  const last = day > today ? today : day; const from = addDays(last, -6);
  const lots = new Map(state.lots.map(l => [l.id, l])); const products = new Map(state.products.map(p => [p.id, p]));
  const lotName = (lotId: string) => { const lot = lots.get(lotId); return lot ? `${products.get(lot.productId)?.code ?? 'articolo'} lotto ${lot.code}` : 'lotto'; };
  for (const o of state.orders) {
    const ts = o.ts;
    if (ts && activeOrder(o)) {
      if (ts.number && ts.date) out.emessiNonPartiti.push({ orderId: o.id, customer: o.customer, text: `${docReference({ kind: ts.kind, number: ts.number, date: ts.date })} · ${o.customer}: emesso in TeamSystem, merce non ancora partita.` });
      else out.passatiSenzaNumero.push({ orderId: o.id, customer: o.customer, text: `${o.customer} (rif. ${ts.ref}): passato a TeamSystem${ts.sentAt ? ` il ${dmy(romeDay(ts.sentAt))}` : ''}, numero non ancora registrato.` });
    }
    const shipments = orderShipments(o); const docs = o.documents.filter(d => d.quantities?.length);
    shipments.forEach((sh, i) => {
      const d = docs[i]; const when = romeDay(sh.at);
      const emitted = !d.doc && !sh.correction && o.ts ? issued.get(o.ts.ref) : undefined;
      if (emitted && emitted.issuedAt <= sh.at && when >= from && when <= last) out.riferimentoConEmesso.push({ orderId: o.id, customer: o.customer, text: `${o.customer} · uscita ${sh.n} del ${dmy(when)}: partita con il riferimento «${sh.reference}» mentre c’era il ${emitted.text} emesso in TeamSystem. Controlla quale documento ha accompagnato la merce.` });
      else if (!d.doc && !sh.correction && when >= from && when <= last) out.partitiSenzaDocumento.push({ orderId: o.id, customer: o.customer, text: `${o.customer} · uscita ${sh.n} del ${dmy(when)}: partita con il riferimento «${sh.reference}», senza documento di TeamSystem.` });
      if (!d.doc || when !== day || !d.prepared) return;
      const sent = new Map<string, number>(); for (const q of d.quantities) sent.set(q.lotId, (sent.get(q.lotId) ?? 0) + q.quantity);
      const ready = new Map<string, number>(); for (const l of d.prepared.lines) if (l.quantity > 0) ready.set(l.lotId, l.quantity);
      const diff = [...new Set([...sent.keys(), ...ready.keys()])].filter(id => (sent.get(id) ?? 0) !== (ready.get(id) ?? 0))
        .map(id => `${lotName(id)}: ${sent.get(id) ?? 0} invece di ${ready.get(id) ?? 0}`);
      if (diff.length) out.partitiDiversi.push({ orderId: o.id, customer: o.customer, text: `${o.customer} · ${sh.reference}: partito diverso dal pronto (${diff.join('; ')}). Correggi il documento in TeamSystem.` });
    });
  }
  return out;
}

/** Distanza oltre la quale un numero si fa ricontrollare (1280 dopo 128): solo un avviso, non blocca. */
// Correzione giro 1 (simulazione breve: DDT 12 scritto al posto di 2 senza avviso): da 50 a 10. È solo un avviso, non blocca.
export const TS_FAR_NUMBER = 10;
/**
 * Avviso se il numero scritto è lontano dall'ultimo salvato dello stesso tipo e anno (osservatore, 14/12/2026: un 1280
 * scritto al posto di 128). Solo numeri fatti di cifre; '' se va bene o se non c'è un numero di prima.
 */
export function farNumberText(index: State['docIndex'], kind: DocKind, day: string, number: string): string {
  const n = Number(number); if (!/^\d+$/.test(number) || !Number.isSafeInteger(n)) return '';
  const used = (index?.[docSeriesKey(kind, day)] ?? []).filter(x => /^\d+$/.test(x)).map(Number).filter(x => x !== n);
  if (!used.length) return '';
  const last = Math.max(...used);
  return Math.abs(n - last) > TS_FAR_NUMBER ? `Attenzione: l’ultimo ${kind === 'DDT' ? 'DDT' : 'numero di fattura'} salvato del ${day.slice(0, 4)} è il ${last}. Controlla che ${n} sia giusto.` : '';
}
