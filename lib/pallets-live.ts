/**
 * Pedane P11 (15/12/2026): Magazzino dal vivo, il modello puro della pagina dell'ufficio (architetto.md v3.1,
 * «Magazzino dal vivo (P11)»). Il tipo Live l'ha fissato P1 e qui resta uguale: le parti in più della pagina (rimedio del
 * FERMO, prossima proposta, pedane per posto) sono funzioni a parte, tutte pure. La pagina non salva niente.
 *
 * Le letture arrivano come righe dello storico (`pallet.read` con il testo fisso di readDetail, più le righe delle azioni
 * `pallet.place|move|load`) da GET /api/workspace/magazzino-vivo; qui diventano LiveRead: una per scansione, con l'ora
 * vera della lettura (anche se è arrivata dopo, con la rete persa), chi l'ha fatta e le azioni dello stesso salvataggio.
 */
import { activeOrder, openOrderLines, todayRome, type State } from './domain.ts';
import { PALLET_CODE, parseReadDetail, type PalletRead } from './pallets.ts';
import { guide, orderCartons, residualPercent, SEARCH_WHY, stillToLoad, truckNumberOf } from './pallets-load.ts';
import { palletIssues } from './pallets-issues.ts';
import { lotUnitsToCartons } from './pallets-units.ts';
import { lotBlock } from './pallets-move.ts';
import { PEDANE, shortCode } from './pedane-parole.ts';

export type Live = { fermi: PalletRead[]; ordini: { orderId: string; letti: number; dovuti: number }[]; letture: PalletRead[]; daSistemare: number };

/**
 * Scritte di P11 che non sono già in PEDANE. Stesse regole di pedane-parole.ts (nessuna parola vietata, «posto» solo per i
 * cartelli L): le controlla tests/pallets-live.test.ts con parolaVietata. Da spostare in pedane-parole.ts all'unione.
 */
export const VIVO = {
  goRemedy: (place: string) => `Il magazziniere va al posto ${place}. Se non la trova: cambia il lotto dell’ordine`,
  noneRemedy: 'Nessuna pedana giusta in cella: cambia il lotto dell’ordine',
  otherGood: (lot: string, place: string) => `Altro lotto buono: ${lot} al posto ${place}`,
  since: (min: number) => min < 1 ? 'adesso' : `da ${min} min`,
  noStop: 'Nessun FERMO in corso',
  loading: 'Ordini in carico',
  noLoading: 'Nessun ordine in carico oggi',
  ofDue: (read: number, due: number) => `${read} di ${due} cartoni`,
  reads: 'Letture di oggi',
  noReads: 'Nessuna lettura oggi',
  done: (what: string) => `fatto: ${what}`,
  /** Correzione 1, D10: una riga FERMO già risolta lo dice, così non contraddice «FERMO in corso (0)». */
  solved: 'risolto',
  /** Correzione 1, D11: sul telefono le letture giuste stanno insieme, chiuse. */
  okGroup: (n: number) => `Giuste: ${n}`,
  byPlace: 'Pedane in cella per posto',
  noPallets: 'Nessuna pedana in cella',
  noPlace: 'Senza posto',
  toMagazzino: 'Apri Magazzino',
  more: (n: number) => `Altre ${n}`,
  order: (name: string) => `Ordine ${name}`,
  truck: (n: number) => `camion n. ${n}`,
  offNote: 'Si accendono in Configurazione › Carichi e documenti.',
  colTime: 'Ora', colWho: 'Chi', colCode: 'Pedana', colPlace: 'Posto', colLot: 'Lotto', colCartons: 'Cartoni', colOutcome: 'Esito',
} as const;

/**
 * Ritmo delle letture (una costante in un punto). Normale: ogni 3 s se nell'ultimo quarto d'ora c'è stata una lettura,
 * altrimenti ogni 10 s; lo stato si rilegge solo quando cambia la versione, al massimo ogni 5 s. Se M0 misura più di
 * 45.000 richieste al giorno si passa ad «alto»: 5 s / 15 s e stato al massimo ogni 10 s (Teo lo sa).
 */
export const VIVO_RITMO = {
  normale: { fast: 3_000, slow: 10_000, state: 5_000 },
  alto: { fast: 5_000, slow: 15_000, state: 10_000 },
  recentMs: 15 * 60_000,
  failAfter: 3,
  page: 100,
} as const;
/** Vero solo se M0 supera 45.000 richieste al giorno (architetto.md v3.1, «Costo»). */
export const M0_ALTO = false;

/** Attesa prima della prossima lettura: 3 s se l'ultima scansione è di meno di 15 minuti fa, altrimenti 10 s (V6). */
export function pollDelay(lastReadAt: string | undefined, nowMs: number, alto: boolean = M0_ALTO): number {
  const r = alto ? VIVO_RITMO.alto : VIVO_RITMO.normale;
  const t = lastReadAt ? Date.parse(lastReadAt) : NaN;
  return Number.isFinite(t) && nowMs - t < VIVO_RITMO.recentMs ? r.fast : r.slow;
}

/**
 * Scarto fra l'orologio del server e quello del PC (ms da aggiungere a Date.now()): l'orologio del PC dell'ufficio può
 * essere avanti o indietro. serverTime rovinato = 0 (si usa il PC, come prima). Collaudo P11, difetto 2.
 */
export function serverSkew(serverTime: string, pcNowMs: number): number {
  const t = Date.parse(serverTime);
  return Number.isFinite(t) ? t - pcNowMs : 0;
}

/**
 * Ritmo della pagina (V6) con un solo orologio, quello del server: l'ultima scansione è contata dall'ora del suo
 * salvataggio (`saved`, ora del server) e `serverNowMs` è Date.now() + serverSkew. Così un PC avanti di 20 minuti non
 * fa passare la pagina al ritmo calmo (prova: tests/pallets-live.test.ts, «V6 con l'orologio del PC sbagliato»).
 */
export function liveDelay(reads: readonly LiveRead[], serverNowMs: number, alto: boolean = M0_ALTO): number {
  const last = reads.reduce<string | undefined>((m, r) => !m || r.saved > m ? r.saved : m, undefined);
  return pollDelay(last, serverNowMs, alto);
}

/** Una riga dello storico come la dà l'endpoint. */
export type LiveRow = { id: string; at: string; action: string; detail: string; actor?: string | null };
/** Una scansione per la pagina: la lettura, l'id della riga, l'ora del salvataggio, chi e le azioni dello stesso salvataggio. */
export type LiveRead = PalletRead & { id: string; saved: string; chi?: string; fatto: { id: string; text: string }[] };

/** Azioni mostrate sotto la loro lettura come «fatto: …». */
export const LIVE_ACTIONS = ['pallet.place', 'pallet.move', 'pallet.load'] as const;
/** «teo@esempio» → «teo»: chi, la parte prima della @. */
export const whoOf = (actor?: string | null) => actor ? actor.split('@')[0].trim() || undefined : undefined;

/**
 * Aggiunge alle letture già note le righe nuove dell'endpoint: nessun doppione (stesso id = stessa riga, V12), righe che non
 * hanno la forma di readDetail scartate (mai una lettura indovinata), le azioni attaccate alla lettura dello stesso
 * salvataggio (stessa ora di salvataggio e stessa persona; se sono più d'una, la più nuova, cioè quella che chiude il gesto).
 * Un'azione arrivata in un giro dopo la sua lettura (pagina da 100) si attacca lo stesso. Non cambia `prev`.
 */
export function addRows(prev: readonly LiveRead[], rows: readonly LiveRow[]): LiveRead[] {
  const out = prev.map(r => ({ ...r, fatto: [...r.fatto] }));
  const seen = new Set<string>();
  for (const r of out) { seen.add(r.id); for (const f of r.fatto) seen.add(f.id); }
  const actions: LiveRow[] = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    if (row.action === 'pallet.read') {
      let read: PalletRead;
      try { read = parseReadDetail(row.detail); } catch { continue; }
      if (Number.isNaN(Date.parse(read.at))) continue;
      seen.add(row.id);
      const chi = whoOf(row.actor);
      out.push({ ...read, id: row.id, saved: row.at, ...(chi ? { chi } : {}), fatto: [] });
    } else if ((LIVE_ACTIONS as readonly string[]).includes(row.action)) actions.push(row);
  }
  for (const a of actions) {
    if (seen.has(a.id)) continue;
    const chi = whoOf(a.actor);
    const same = out.filter(r => r.saved === a.at && r.chi === chi).sort((x, y) => y.at.localeCompare(x.at));
    if (!same[0]) continue;
    seen.add(a.id);
    same[0].fatto.push({ id: a.id, text: a.detail });
  }
  return out;
}

/** Letture di oggi in ordine di ora vera (a pari ora, nell'ordine in cui sono arrivate). */
function chronological<T extends PalletRead>(reads: readonly T[], today: string): T[] {
  return reads.map((r, i) => ({ r, i })).filter(x => todayRome(x.r.at) === today)
    .sort((a, b) => a.r.at.localeCompare(b.r.at) || a.i - b.i).map(x => x.r);
}
const chiOf = (r: PalletRead) => (r as Partial<LiveRead>).chi ?? '';

/**
 * Ordine di ogni lettura: quello scritto nella lettura (Foglio di carico) o, se manca, l'ultimo Foglio di carico letto
 * prima dalla stessa persona (sull'iPad il foglio vale finché non se ne legge un altro).
 */
function withOrders<T extends PalletRead>(list: T[]): T[] {
  const current = new Map<string, string>();
  return list.map(r => {
    const chi = chiOf(r);
    if (r.o) { current.set(chi, r.o); return r; }
    const o = current.get(chi);
    return o ? { ...r, o } : r;
  });
}

/**
 * Il modello della pagina (puro). Solo le letture di oggi (giorno di Roma).
 * - fermi: le letture rosse (esito fermo) senza una lettura giusta di una pedana dopo, per lo stesso ordine (o, senza
 *   ordine, della stessa persona), la più nuova in alto; le arancioni non ci vanno mai (V16);
 * - ordini: gli ordini letti oggi o con pedane in uscita, ancora attivi: cartoni sulle pedane in uscita su cartoni dovuti;
 * - letture: una per scansione, la più nuova in alto (anche a metà gesto, V13), con l'ordine del Foglio di carico;
 * - daSistemare: quante voci ha palletIssues (P7).
 */
function fermoSolved(state: State, r: PalletRead, after: PalletRead[]): boolean {
  const order = state.orders.find(o => o.id === r.o);
  // Ordine sconosciuto: il FERMO resta finché non c'è un Carica (mai nascosto per caso).
  if (order && (!activeOrder(order) || !stillToLoad(state, order).size)) return true;
  return after.some(x => x.esito === 'ok' && x.o === r.o && PALLET_CODE.test(x.code) && (state.pallets ?? []).some(p => p.c === x.code && p.s === 'k' && p.o === r.o));
}

export function liveModel(state: State, reads: PalletRead[], today: string): Live {
  const list = withOrders(chronological(reads, today));
  const keyOf = (r: PalletRead) => r.o ? `o:${r.o}` : `chi:${chiOf(r)}`;
  const fermi: PalletRead[] = [];
  list.forEach((r, i) => {
    if (r.esito !== 'fermo') return;
    const key = keyOf(r);
    // Correzione 2 (difetto 12): con un ordine il FERMO si chiude solo con un Carica per quell'ordine (una lettura giusta
    // dopo il FERMO di una pedana che adesso è in uscita per lo stesso ordine: vale anche dopo Cambia il lotto, con la
    // pedana del lotto nuovo), oppure se l'ordine non è più attivo o non ha più niente da caricare. Una lettura giusta
    // qualunque non basta più. Senza ordine resta la regola di prima: una lettura giusta della stessa persona.
    const solved = r.o ? fermoSolved(state, r, list.slice(i + 1)) : list.slice(i + 1).some(x => x.esito === 'ok' && PALLET_CODE.test(x.code) && keyOf(x) === key);
    if (!solved) fermi.push(r);
  });
  const orderIds: string[] = [];
  const touch = (id?: string) => { if (id && !orderIds.includes(id)) orderIds.push(id); };
  for (const r of [...list].reverse()) touch(r.o);
  for (const p of state.pallets ?? []) if (p.s === 'k') touch(p.o);
  const ordini: Live['ordini'] = [];
  for (const id of orderIds) {
    const order = state.orders.find(o => o.id === id);
    if (!order || !activeOrder(order)) continue;
    // In cartoni come stillToLoad (correzione 2, difetto 8): le righe dell'ordine sono in unità di magazzino.
    const dovuti = openOrderLines(order).reduce((s, l) => s + lotUnitsToCartons(state, l.lotId, Math.max(0, l.quantity - l.shipped), 'up'), 0);
    if (!dovuti) continue;
    const rest = [...stillToLoad(state, order).values()].reduce((s, n) => s + n, 0);
    ordini.push({ orderId: id, letti: dovuti - rest, dovuti });
  }
  let daSistemare = 0;
  try { daSistemare = palletIssues(state, today).length; } catch { daSistemare = 0; }
  return { fermi: fermi.reverse(), ordini, letture: [...list].reverse(), daSistemare };
}

const lotCode = (state: State, lotId?: string) => lotId ? state.lots.find(l => l.id === lotId)?.code ?? lotId.slice(0, 8) : '';
/** Codice del lotto da mostrare per una lettura (nella lettura c'è l'id del lotto). */
export const readLot = (state: State, r: PalletRead) => lotCode(state, r.lot);

/**
 * Un altro lotto buono per l'ordine, fuori dal Foglio di carico: stesso articolo di una riga ancora da caricare, lotto non
 * dell'ordine, non bloccato, vita residua non sotto il minimo del cliente, su una pedana in cella (non «da cercare»).
 * Il più vecchio prima (codice del lotto), poi il posto. Serve solo a scriverlo nel rimedio: non cambia niente.
 */
export function otherGoodLot(state: State, orderId: string, today: string): { lot: string; place: string; pallet: string } | undefined {
  const order = state.orders.find(o => o.id === orderId);
  if (!order || !activeOrder(order) || state.palletCfg?.on !== true) return;
  const rest = stillToLoad(state, order);
  const inOrder = new Set(openOrderLines(order).map(l => l.lotId));
  const products = new Set([...rest.keys()].map(id => state.lots.find(l => l.id === id)?.productId).filter(Boolean));
  const min = state.customers?.find(c => c.id === order.customerId)?.minResidualPercent;
  const good = (lotId: string) => {
    const lot = state.lots.find(l => l.id === lotId);
    if (!lot || !products.has(lot.productId) || inOrder.has(lotId) || (lot.blocked ?? 0) > 0) return false;
    if (min) { const pct = residualPercent(lot, today); if (pct !== undefined && pct < min) return false; }
    return true;
  };
  const found: { lot: string; place: string; pallet: string }[] = [];
  for (const p of state.pallets ?? []) {
    if (p.s !== 'c' || !p.l || p.why === SEARCH_WHY) continue;
    for (const [id, n] of p.r) if (n > 0 && good(id)) found.push({ lot: lotCode(state, id), place: p.l, pallet: p.c });
  }
  return found.sort((a, b) => a.lot.localeCompare(b.lot) || a.place.localeCompare(b.place) || a.pallet.localeCompare(b.pallet))[0];
}

/** Il rimedio scritto di un FERMO: dove va il magazziniere e, se c'è, l'altro lotto buono. */
export function fermoRemedy(state: State, fermo: PalletRead, today: string): string[] {
  if (!fermo.o) return fermo.dopo ? [fermo.dopo] : [];
  const g = guide(state, fermo.o, today);
  const row = g.rows.find(r => r.pallet && r.place);
  const out = [row?.place ? VIVO.goRemedy(row.place) : VIVO.noneRemedy];
  const other = otherGoodLot(state, fermo.o, today);
  if (other) out.push(VIVO.otherGood(other.lot, other.place));
  return out;
}

/** La riga di un ordine in carico: nome, prossima proposta («Vai al posto LB01, pedana …0007»), completo o no, camion n. */
export function orderLine(state: State, orderId: string, today: string): { name: string; next: string; done: boolean; truck?: number } {
  const order = state.orders.find(o => o.id === orderId);
  const g = guide(state, orderId, today);
  const row = g.rows.find(r => r.pallet && r.place);
  const next = g.done ? PEDANE.orderDone : row?.pallet && row.place ? PEDANE.goTo(row.place, row.pallet) : g.fermo ?? PEDANE.noneInCell;
  const truck = truckNumberOf(state, orderId, today);
  return { name: order?.customer ?? orderId.slice(0, 8), next, done: g.done, ...(truck !== undefined ? { truck } : {}) };
}

/** Pedane in cella per posto: miste (più lotti) in giallo, con un lotto bloccato in rosso; senza posto in fondo. */
export function palletsByPlace(state: State): { place: string; pallets: { code: string; text: string; mixed: boolean; blocked: boolean }[] }[] {
  const groups = new Map<string, { code: string; text: string; mixed: boolean; blocked: boolean }[]>();
  for (const p of state.pallets ?? []) {
    if (p.s !== 'c' && p.s !== 'n') continue;
    const rows = p.r.filter(([, n]) => n > 0);
    if (!rows.length) continue;
    const place = p.s === 'c' && p.l ? p.l : '';
    const text = rows.map(([id, n]) => `${lotCode(state, id)} · ${PEDANE.cartons(n)}`).join(' + ');
    const blocked = rows.some(([id]) => lotBlock(state, id) === 'tutto'); // revisione PR #89 (M4): solo il lotto bloccato per intero
    const list = groups.get(place) ?? [];
    list.push({ code: p.c, text, mixed: rows.length > 1, blocked });
    groups.set(place, list);
  }
  return [...groups.entries()].sort(([a], [b]) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b))
    .map(([place, pallets]) => ({ place, pallets: pallets.sort((x, y) => x.code.localeCompare(y.code)) }));
}

/** Codice di una pedana per la riga: «…0031»; posti, fogli e altro così come sono. */
export const codeText = (code: string) => PALLET_CODE.test(code) ? shortCode(code) : code;
/** Minuti passati da una lettura (mai negativi). */
export const minutesSince = (at: string, nowMs: number) => Math.max(0, Math.floor((nowMs - Date.parse(at)) / 60_000));
