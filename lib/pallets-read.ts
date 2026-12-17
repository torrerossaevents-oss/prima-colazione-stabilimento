/**
 * Pedane P4 (15/12/2026): unico punto dell'ordine delle letture e coda dei salvataggi dell'iPad.
 *
 * Ordine delle letture, sempre (architetto.md v3.1): [Foglio di carico, solo se è per un ordine] → pedana da cui togli →
 * dove metti (posto = Metti al posto, pedana = Sposta cartoni, foglio PEDANA NUOVA = nasce e riceve i cartoni).
 * - Una pedana letta da sola: la sua scheda subito, «Leggi dove metti, oppure OK».
 * - Un posto o un foglio PEDANA NUOVA come prima lettura: 2 bip «Prima leggi la pedana», niente si muove (G21, proprietà 5).
 * planMove (P5), guide/checkLoad/planLoad (P6) ricevono sempre (da, verso) in quest'ordine; finché sono vuoti la scheda
 * dice quello che rispondono.
 *
 * Ogni scansione (giusta, sbagliata, a metà gesto) entra subito nella coda come pallet.read; la scansione che chiude un
 * gesto viaggia dentro l'azione (stesso salvataggio); un gesto chiuso da OK è un salvataggio subito dopo.
 */
import type { State } from './domain.ts';
import { PALLET_READS_MAX, type PalletAction, type PalletOutcome, type PalletRead } from './pallets.ts';
import { classifyScan, type PlaceAction, type Scan } from './pallets-places.ts';
import { checkLoad, guide, planLoad, type Guide, type Verdict } from './pallets-load.ts';
import { planMove } from './pallets-move.ts';
import { CELLA, PEDANE } from './pedane-parole.ts';

/** Scheda da mostrare sull'iPad. kind: vuota = in attesa; pedana = scheda della pedana; vai = «Vai al posto …»; fermo; fine. */
export type Card = { kind: 'vuota' | 'pedana' | 'vai' | 'fermo' | 'fine'; title: string; code?: string; n?: number; place?: string; why?: string };
/**
 * Passo dopo una lettura. `reads` = le letture del gesto ancora aperto (da ripassare alla lettura dopo);
 * `read` = la scansione appena fatta, con esito e motivo (va subito in coda da sola); `action` = il gesto chiuso da questa
 * scansione (la scansione viaggia dentro l'azione, campo `read`); `order` = ordine del Foglio di carico in corso.
 */
export type Step = { card: Card; action?: PalletAction; bip: 1 | 2 | 3; dopo: string; ask?: string; reads: PalletRead[]; read?: PalletRead; order?: string };
/** Funzioni degli altri pezzi (sostituibili nelle prove della sola grammatica). */
export type Planners = { move: typeof planMove; load: typeof planLoad; guide: typeof guide; check: typeof checkLoad };
export type ReadCtx = { now: string; orderId?: string; plan?: Partial<Planners> };

/** Piano B del rischio «troppi salvataggi» (architetto.md, Rischi): 0 = ogni lettura parte subito; 2000 = al massimo ogni 2 s. */
export const READ_BATCH_MS = 0;

const BIP: Record<PalletOutcome, 1 | 2 | 3> = { ok: 1, att: 2, fermo: 3 };
const ESITO: Record<1 | 2 | 3, PalletOutcome> = { 1: 'ok', 2: 'att', 3: 'fermo' };
const total = (p: { r: [string, number][] }) => p.r.reduce((s, [, n]) => s + n, 0);

/** La proposta del carico guidato come scheda «Vai al posto …» (vuota finché P6 non c'è). */
function goCard(g: Guide | undefined): { card: Card; dopo: string } {
  if (g?.done) return { card: { kind: 'fine', title: PEDANE.orderDoneNext }, dopo: PEDANE.orderDoneNext.slice(PEDANE.orderDoneNext.indexOf(PEDANE.next) + PEDANE.next.length + 1) };
  const row = g?.rows.find(r => r.pallet && r.place);
  if (row?.pallet && row.place) return { card: { kind: 'vai', title: PEDANE.goTo(row.place, row.pallet), code: row.pallet, place: row.place, n: row.cartons }, dopo: PEDANE.goTo(row.place, row.pallet) };
  return { card: { kind: 'vai', title: CELLA.goToEmpty }, dopo: CELLA.readPallet };
}

/** Lettura con esito: quello che l'iPad ha mostrato. */
function withRead(raw: PalletRead, scan: Scan, bip: 1 | 2 | 3, extra: Partial<PalletRead>): PalletRead {
  const out: PalletRead = { at: raw.at, code: scan.code || '?', esito: ESITO[bip] };
  if (scan.kind === 'place') out.l = scan.code;
  if ((scan.kind === 'pallet' || scan.kind === 'new') && scan.pallet.l) out.l = scan.pallet.l;
  if (scan.kind === 'pallet') { out.n = total(scan.pallet); if (scan.pallet.r.length === 1) out.lot = scan.pallet.r[0][0]; }
  if (scan.kind === 'sheet') out.o = scan.orderId;
  return { ...out, ...extra };
}

const palletCard = (p: { c: string; r: [string, number][]; l?: string }): Card => ({ kind: 'pedana', title: String(total(p)), code: p.c, n: total(p), ...(p.l ? { place: p.l } : {}) });

/**
 * L'unico punto dell'ordine delle letture. `reads` = letture del gesto aperto (Step.reads della lettura prima) più la
 * nuova in fondo (bastano `at` e `code`: l'esito lo decide qui). `ctx.orderId` = Foglio di carico in corso.
 */
export function nextStep(state: State, reads: PalletRead[], ctx: ReadCtx): Step {
  const plan: Planners = { move: planMove, load: planLoad, guide, check: checkLoad, ...ctx.plan };
  const last = reads[reads.length - 1];
  const order = ctx.orderId;
  const today = ctx.now.slice(0, 10);
  const proposal = () => goCard(order ? plan.guide(state, order, today) : undefined);
  const waiting = order ? proposal().dopo : CELLA.readPalletOrSheet;
  const keep = order ? { order } : {};
  if (!last) return { card: { kind: 'vuota', title: waiting }, bip: 1, dopo: waiting, reads: [], ...keep };
  const scan = classifyScan(state, last.code);
  const prev = reads.length > 1 ? classifyScan(state, reads[reads.length - 2].code) : undefined;
  const source = prev?.kind === 'pallet' ? prev : undefined;
  const refuse = (bip: 2 | 3, why: string, gesture: PalletRead[] = []): Step => {
    const p = order ? proposal() : undefined;
    const dopo = gesture.length ? CELLA.readWhere : p?.dopo ?? CELLA.readPallet;
    const card: Card = { kind: bip === 3 ? 'fermo' : p ? p.card.kind : 'vuota', title: why, why, ...(p?.card.code ? { code: p.card.code, place: p.card.place, n: p.card.n } : {}) };
    return { card, bip, dopo, reads: gesture, read: withRead(last, scan, bip, { why, ...(p?.card.code ? { dopo: p.dopo } : {}) }), ...keep };
  };

  // Codice non conosciuto: 2 bip, il gesto aperto resta com'era.
  if (scan.kind === 'unknown') return refuse(2, CELLA.unknown, source ? reads.slice(0, -1) : []);

  // Foglio di carico: vale finché non se ne legge un altro (o Riepilogo). Chiude il gesto aperto senza muovere niente.
  if (scan.kind === 'sheet') {
    const g = goCard(plan.guide(state, scan.orderId, today));
    return { card: g.card, bip: 1, dopo: g.dopo, reads: [], read: withRead(last, scan, 1, g.card.code ? { dopo: g.dopo } : {}), order: scan.orderId };
  }

  // Dove metti letto senza la pedana prima (posto o PEDANA NUOVA come prima lettura): 2 bip, niente si muove.
  if (!source && (scan.kind === 'place' || scan.kind === 'new')) return refuse(2, PEDANE.firstPallet);

  if (scan.kind === 'pallet') {
    const p = scan.pallet;
    // Stessa pedana letta di nuovo (doppia lettura della pistola): nessuna seconda azione, il gesto resta aperto.
    if (source && source.code === scan.code) return { card: palletCard(p), bip: 1, dopo: CELLA.readWhere, ask: CELLA.orOk, reads: reads.slice(0, -1), read: withRead(last, scan, 1, {}), ...keep };
    if (p.s === 'z') return refuse(2, CELLA.closed(p.c, p.why && /^P\d{10}$/.test(p.why) ? p.why : undefined));
    if (p.s === 'x') return refuse(2, CELLA.gone(p.c));
    if (source) {
      // Pedana → pedana = Sposta cartoni (P5; nel carico guidato P6).
      const step = order ? plan.load(state, order, source.code, scan.code) : plan.move(state, source.code, scan.code);
      return mergePlanned(step, last, scan, reads, order);
    }
    if (order) {
      // Carico guidato: la pedana letta subito dopo il Foglio di carico passa da checkLoad (FERMO prima di ogni foglio bianco).
      const v: Verdict = plan.check(state, order, p.c, today);
      if (v.esito !== 'ok') return refuse(BIP[v.esito] as 2 | 3, v.why ?? PEDANE.notThat);
      // Il gesto resta aperto solo se il carico chiede il foglio PEDANA NUOVA: «già caricata» (G14) lo chiude.
      const step = plan.load(state, order, p.c);
      return mergePlanned(step, last, scan, step.ask ? [{ ...last, code: p.c }] : [], order);
    }
    // Pedana letta da sola: la sua scheda subito.
    return { card: palletCard(p), bip: 1, dopo: CELLA.readWhere, ask: CELLA.orOk, reads: [{ ...last, code: p.c }], read: withRead(last, scan, 1, {}), ...keep };
  }

  // Da qui c'è la pedana da cui togli (source).
  const from = source!;
  if (scan.kind === 'place') {
    const p = from.pallet;
    if (p.s === 'k') return refuse(2, p.o ? CELLA.ofOrder(p.c, p.o) : CELLA.cannotPlace(p.c));
    if (p.s !== 'n' && p.s !== 'c') return refuse(2, CELLA.cannotPlace(p.c));
    const read = withRead(last, scan, 1, {});
    // Già a quel posto (stessa coppia letta due volte, caso 9): nessuna seconda azione.
    if (p.s === 'c' && p.l === scan.code) return { card: { kind: 'vuota', title: CELLA.already(p.c, scan.code), code: p.c, place: scan.code }, bip: 1, dopo: waiting, reads: [], read, ...keep };
    const action: PlaceAction = { type: 'pallet.place', code: p.c, l: scan.code, read };
    return { card: { kind: 'vuota', title: CELLA.placed(p.c, scan.code), code: p.c, place: scan.code }, action: action as unknown as PalletAction, bip: 1, dopo: waiting, reads: [], ...keep };
  }
  // Pedana → foglio PEDANA NUOVA: Sposta cartoni verso il foglio bianco (P5; nel carico guidato P6).
  const step = order ? plan.load(state, order, from.code, scan.code) : plan.move(state, from.code, scan.code);
  return mergePlanned(step, last, scan, reads, order);
}

/** Unisce il passo dei pezzi P5/P6 con la lettura: la scansione va nell'azione, se c'è; altrimenti subito in coda. */
function mergePlanned(step: Step, last: PalletRead, scan: Scan, gesture: PalletRead[], order?: string): Step {
  const read = withRead(last, scan, step.bip, step.card.why ? { why: step.card.why } : {});
  const out: Step = { ...step, reads: step.action ? [] : step.bip === 1 ? gesture : [], ...(order ? { order } : {}) };
  if (step.action) out.action = { ...step.action, read } as PalletAction;
  else out.read = read;
  if (!out.dopo) out.dopo = CELLA.readPallet;
  return out;
}

/** Cartoni da spostare dopo «Non è così»: mai sotto 1 (caso 10, rifiuto gentile) né sopra quelli della pedana. */
export function cartonsOk(n: number, max: number): string | undefined {
  if (!Number.isSafeInteger(n) || n <= 0) return CELLA.zero;
  if (n > max) return CELLA.cartons(max);
}

/** «Annulla l'ultima»: solo entro 2 minuti (caso 17). */
export const UNDO_MS = 2 * 60_000;
export function canUndo(lastAt: string | undefined, now: string): boolean {
  if (!lastAt) return false;
  const d = Date.parse(now) - Date.parse(lastAt);
  return d >= 0 && d <= UNDO_MS;
}

// ——— Coda dei salvataggi ————————————————————————————————————————————————————————————————————

/** Esito di un invio: ok; 409 con lo stato nuovo; rete persa (0) o errore del server (5xx); rifiuto (altri 4xx). */
export type SendResult = { ok: true; state?: State } | { ok: false; status: number; state?: State; error?: string };
export type Sender = (action: PalletAction, requestId: string) => Promise<SendResult>;
/** Un elemento della coda: una lettura sola, oppure un'azione (con la sua lettura dentro). */
export type QueueItem =
  | { kind: 'read'; read: PalletRead }
  | { kind: 'action'; action: PalletAction; requestId?: string; retried?: boolean; recheck?: (state: State) => PalletAction | undefined };
export type QueueEvents = {
  /** Dopo un 409 su un'azione con esito diverso: la scheda nuova con 2 bip. */
  onConflict?: (state: State | undefined) => void;
  onError?: (error: string) => void;
  onChange?: (info: { waiting: number; offline: boolean; inFlight: boolean }) => void;
};

/**
 * Coda dell'iPad: un salvataggio alla volta, in ordine. Le letture arrivate mentre un salvataggio è in viaggio partono
 * insieme nel successivo (un solo pallet.read con `earlier`, al massimo 50). Rete persa: le tiene e le manda al ritorno
 * (ognuna ha la sua ora vera). Un pacchetto già partito si ripete identico con lo stesso requestId (il server non fa
 * doppioni). 409 su pallet.read: si rimanda così com'è; 409 su un'azione: `recheck` sul nuovo stato e una sola
 * ripetizione con un nuovo requestId se l'esito è lo stesso, altrimenti onConflict.
 */
export class SaveQueue {
  private items: QueueItem[] = [];
  private busy = false;
  private offline = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private fails = 0;
  /** Pacchetto di letture in testa già partito: stesso numero di letture e stesso requestId finché non è salvato. */
  private batch: { id: string; count: number } | undefined;
  private send: Sender;
  private newId: () => string;
  private events: QueueEvents;
  private batchMs: number;
  private retryMs: number;
  constructor(send: Sender, newId: () => string, events: QueueEvents = {}, batchMs = READ_BATCH_MS, retryMs = 1_000) {
    this.send = send; this.newId = newId; this.events = events; this.batchMs = batchMs; this.retryMs = retryMs;
  }

  get waiting() { return this.items.length; }
  get isOffline() { return this.offline; }
  get inFlight() { return this.busy; }

  push(item: QueueItem) { this.items.push(item); this.changed(); this.schedule(this.batchMs); }
  /** Rete tornata (evento online): riparte subito. */
  wake() { this.fails = 0; if (this.timer) { clearTimeout(this.timer); this.timer = undefined; } this.schedule(0); }
  /** Aspetta che la coda sia vuota e niente sia in viaggio (per le prove). */
  async drain(limitMs = 5_000) { const end = Date.now() + limitMs; while ((this.items.length || this.busy) && Date.now() < end) await new Promise(r => setTimeout(r, 5)); }
  stop() { if (this.timer) clearTimeout(this.timer); this.timer = undefined; }

  private changed() { this.events.onChange?.({ waiting: this.items.length, offline: this.offline, inFlight: this.busy }); }
  private schedule(ms: number) {
    if (this.busy || this.timer) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.flush(); }, ms);
  }

  /** Prossimo salvataggio: le letture in testa tutte insieme, oppure la prima azione da sola. */
  private next(): { action: PalletAction; count: number; id: string; item?: Extract<QueueItem, { kind: 'action' }> } | undefined {
    const first = this.items[0];
    if (!first) return;
    if (first.kind === 'action') return { action: first.action, count: 1, id: first.requestId ??= this.newId(), item: first };
    const reads: PalletRead[] = [];
    const max = this.batch?.count ?? PALLET_READS_MAX;
    for (const it of this.items) { if (it.kind !== 'read' || reads.length >= max) break; reads.push(it.read); }
    this.batch ??= { id: this.newId(), count: reads.length };
    const read = reads[reads.length - 1];
    return { action: reads.length > 1 ? { type: 'pallet.read', read, earlier: reads.slice(0, -1) } : { type: 'pallet.read', read }, count: reads.length, id: this.batch.id };
  }

  private async flush(): Promise<void> {
    if (this.busy) return;
    const job = this.next();
    if (!job) return;
    this.busy = true; this.changed();
    let res: SendResult;
    try { res = await this.send(job.action, job.id); }
    catch { res = { ok: false, status: 0 }; }
    this.busy = false;
    if (res.ok) {
      this.items.splice(0, job.count); this.offline = false; this.fails = 0; this.batch = undefined;
      this.changed(); if (this.items.length) this.schedule(0);
      return;
    }
    if (res.status === 0 || res.status >= 500) {
      // Rete persa o risposta incerta: si tiene tutto e si riprova uguale (stesso requestId: il server non fa doppioni).
      this.offline = true; this.fails++; this.changed();
      this.schedule(Math.min(this.retryMs * this.fails, 10_000));
      return;
    }
    if (res.status === 409) {
      // Letture: si rimandano così come sono, con un requestId nuovo (la versione è cambiata, il server non le ha salvate).
      if (!job.item) { this.batch = undefined; this.changed(); this.schedule(0); return; }
      const again = !job.item.retried && res.state ? job.item.recheck?.(res.state) : undefined;
      if (again) { this.items[0] = { ...job.item, action: again, requestId: this.newId(), retried: true }; this.changed(); this.schedule(0); return; }
      this.items.shift(); this.changed(); this.events.onConflict?.(res.state); if (this.items.length) this.schedule(0);
      return;
    }
    // Rifiuto del server (altri 4xx): l'elemento si toglie, la scheda dice perché.
    this.items.splice(0, job.count); this.batch = undefined; this.changed();
    this.events.onError?.(res.error ?? PEDANE.errRead);
    if (this.items.length) this.schedule(0);
  }
}
