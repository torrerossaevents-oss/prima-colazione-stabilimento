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
import { todayRome, type State } from './domain.ts';
import { PALLET_READS_MAX, type CellPallet, type PalletAction, type PalletOutcome, type PalletRead } from './pallets.ts';
import { classifyScan, placeBlocked, type PlaceAction, type Scan } from './pallets-places.ts';
import { checkLoad, guide, orderName, planLoad, type Guide, type Verdict } from './pallets-load.ts';
import { blockedRows, palletFermo, partBlockedWarn, planMove, stornoFermo, stornoWarn } from './pallets-move.ts';
import { CELLA, PEDANE } from './pedane-parole.ts';
import { lotUnitsToCartons } from './pallets-units.ts';

/** Scheda da mostrare sull'iPad. kind: vuota = in attesa; pedana = scheda della pedana; vai = «Vai al posto …»; fermo; fine. */
/** warn = avviso giallo della pedana mista (Sposta cartoni, correzione 2 difetto 14). */
export type Card = { kind: 'vuota' | 'pedana' | 'vai' | 'fermo' | 'fine'; title: string; code?: string; n?: number; place?: string; why?: string; warn?: string };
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
  // Nessuna pedana giusta in cella: il passo è «chiama l'ufficio», non «Leggi la pedana» (correzione 1, D17).
  if (g?.fermo) return { card: { kind: 'vai', title: g.fermo }, dopo: g.fermo };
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
  const today = todayRome(ctx.now);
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
    // Stessa pedana letta di nuovo (doppia lettura della pistola): nessuna seconda azione, il gesto resta aperto. Se la
    // pedana era in FERMO (fuori dal carico guidato) il FERMO resta rosso, con 3 bip (collaudo cella leggera, 17/12/2026;
    // prova: tests/pallets-casi.test.ts, «doppia lettura della pistola»).
    if (source && source.code === scan.code) {
      const still = order ? undefined : fermoAlone(state, p, last, scan, keep);
      if (still) return { ...still, reads: reads.slice(0, -1) };
      return { card: palletCard(p), bip: 1, dopo: CELLA.readWhere, ask: CELLA.orOk, reads: reads.slice(0, -1), read: withRead(last, scan, 1, {}), ...keep };
    }
    if (p.s === 'z') return closedRead(state, p, last, scan, keep, order ? proposal() : undefined) ?? refuse(2, CELLA.closed(p.c, p.why && /^P\d{10}$/.test(p.why) ? p.why : undefined));
    // A1, secondo giro: una pedana segnata partita letta in cella non è più un rifiuto. Scheda con l'avviso giallo, 2 bip,
    // gesto aperto: il posto letto dopo la rimette in cella (applyPlace → palletRecovered). Un gesto aperto prima si chiude.
    if (p.s === 'x') return backHere(state, p, PEDANE.goneHere(p.c, p.why === undefined ? p.e : undefined), last, scan, keep);
    // Gesto aperto su una pedana partita o «da confermare» (aperto solo per leggere il posto): un'altra pedana letta
    // chiude quel gesto e si legge da sola (collaudo s1, R6: prima il rifiuto nominava la pedana letta prima).
    const recovering = source && (source.pallet.s === 'x' || (source.pallet.s === 'k' && source.pallet.q !== undefined));
    if (source && !recovering) {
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
    // A1, secondo giro: pedana «da confermare» (q) letta da sola: 2 bip, il posto dopo la rimette in cella.
    if (p.s === 'k' && p.q !== undefined) return backHere(state, p, PEDANE.maybeGone(p.q), last, scan, keep);
    const fermo = fermoAlone(state, p, last, scan, keep);
    if (fermo) return fermo;
    // Pedana letta da sola: la sua scheda subito. Lotto bloccato in parte (revisione PR #89, M4): avviso giallo, 2 bip.
    // D1 (terzo giro): una pedana con dentro una parte di cartoni stornati: avviso giallo con quei cartoni.
    const warn = stornoWarn(state, p) ?? partBlockedWarn(state, p.r);
    if (warn) return { card: { ...palletCard(p), warn }, bip: 2, dopo: CELLA.readWhere, ask: CELLA.orOk, reads: [{ ...last, code: p.c }], read: withRead(last, scan, 2, { why: warn }), ...keep };
    return { card: palletCard(p), bip: 1, dopo: CELLA.readWhere, ask: CELLA.orOk, reads: [{ ...last, code: p.c }], read: withRead(last, scan, 1, {}), ...keep };
  }

  // Da qui c'è la pedana da cui togli (source).
  const from = source!;
  if (scan.kind === 'place') {
    const p = from.pallet;
    if (p.s === 'k' && p.q === undefined) return refuse(2, p.o ? CELLA.ofOrder(p.c, orderName(state, p.o)) : CELLA.cannotPlace(p.c));
    if (p.s !== 'n' && p.s !== 'c' && p.s !== 'x' && p.s !== 'k') return refuse(2, CELLA.cannotPlace(p.c));
    // Mista con merce bloccata: FERMO, il gesto resta aperto sulla pedana per il foglio PEDANA NUOVA (revisione 89, riga 15).
    const blocked = placeBlocked(state, p);
    if (blocked) return { card: { kind: 'fermo', title: blocked, why: blocked, code: p.c, n: total(p), ...(p.l ? { place: p.l } : {}) }, bip: 3, dopo: CELLA.readNewForFermo, reads: reads.slice(0, -1), read: withRead(last, scan, 3, { why: blocked }), ...keep };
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

/**
 * Correzione 2 del sesto giro (ricontrollo 22718cf: 96004/7, 828282/86; prove W-30, W-31): pedana chiusa (z) che è nella
 * rete del lotto (registro delle scelte o dei ritorni). Dopo un taglio il gestionale può averla chiusa con uno Sposta di
 * pochi cartoni mentre i cartoni veri, stornati, sono ancora lì: FERMO con il motivo, «chiusa: unita in …» resta in warn,
 * poi «chiama l'ufficio» (la pedana chiusa non si mette a un posto). Fuori dalla rete: undefined, 2 bip come prima.
 */
function closedRead(state: State, p: CellPallet, last: PalletRead, scan: Scan, keep: { order?: string }, prop?: { card: Card; dopo: string }): Step | undefined {
  const blocked = (id: string) => (state.lots.find(l => l.id === id)?.blocked ?? 0) > 0;
  const net = state.palletCfg?.on === true ? (state.palletCfg.sv ?? []).find(x => blocked(x.l) && x.c.includes(p.c)) : undefined;
  if (!net) return;
  const why = PEDANE.stornoFermo(net.e);
  const warn = CELLA.closed(p.c, p.why && /^P\d{10}$/.test(p.why) ? p.why : undefined);
  const card: Card = { kind: 'fermo', title: why, why, warn, code: p.c };
  return { card, bip: 3, dopo: prop?.dopo ?? CELLA.callOffice, reads: [], read: withRead(last, scan, 3, { why }), ...keep };
}

/**
 * Pedana segnata partita (x) o «da confermare» (k con q) letta da sola in cella: il gesto resta aperto per il posto, che la
 * rimette in cella. Correzione u1 (collaudo 89d, difetto 4, prova U23 in tests/rev89d-u1-casi.test.ts): se un suo lotto ha
 * merce bloccata (o la pedana è candidata della rete del lotto) potrebbe essere tornata con merce stornata: FERMO, 3 bip,
 * con lo stesso testo; altrimenti l'avviso giallo, 2 bip, come prima.
 */
function backHere(state: State, p: CellPallet, warn: string, last: PalletRead, scan: Scan, keep: { order?: string }): Step {
  const blocked = (id: string) => (state.lots.find(l => l.id === id)?.blocked ?? 0) > 0;
  // Sesto giro 89f (rilievo basso del reparto, prove W-22 e W-23): il FERMO dice il motivo; il testo giallo resta in warn.
  const net = (state.palletCfg?.sv ?? []).find(x => blocked(x.l) && x.c.includes(p.c));
  const row = p.r.find(([id, n]) => n > 0 && blocked(id));
  const lot = row ? state.lots.find(l => l.id === row[0]) : undefined;
  const why = net ? PEDANE.stornoFermo(net.e) : row && lot ? PEDANE.partBlockedLot(Math.min(row[1], lotUnitsToCartons(state, lot.id, lot.blocked ?? 0, 'up')), lot.code) : undefined;
  const fermo = why !== undefined;
  const card = why !== undefined ? { ...palletCard(p), kind: 'fermo' as const, title: why, why, warn } : { ...palletCard(p), warn };
  return { card, bip: fermo ? 3 : 2, dopo: CELLA.readWhere, reads: [{ ...last, code: p.c }], read: withRead(last, scan, fermo ? 3 : 2, { why: warn }), ...keep };
}

/**
 * FERMO di una pedana letta da sola, fuori dal carico guidato (anche quando la pistola la legge due volte).
 * - Pedana TUTTA di lotto bloccato (cella leggera, 17/12/2026): come «Pedane da sistemare» in ufficio, la pedana intera va al
 *   posto BLOCCATI con una sola lettura del posto (prova: tests/pallets-casi.test.ts, «pedana TUTTA di lotto bloccato»).
 * - Pedana mista con un lotto bloccato (caso 21): il gesto resta aperto per il foglio PEDANA NUOVA.
 * FERMO rosso, 3 bip; il gesto resta aperto sulla pedana. undefined = nessun FERMO.
 */
function fermoAlone(state: State, p: CellPallet, last: PalletRead, scan: Scan, keep: { order?: string }): Step | undefined {
  // D1 (secondo giro): merce tornata da «Non parte più» con il lotto bloccato: FERMO, poi il posto BLOCCATI.
  const storno = stornoFermo(state, p);
  if (storno) return { card: { kind: 'fermo', title: storno, why: storno, code: p.c, n: total(p), ...(p.l ? { place: p.l } : {}) }, bip: 3, dopo: CELLA.readBlockedPlace, reads: [{ ...last, code: p.c }], read: withRead(last, scan, 3, { why: storno }), ...keep };
  const blockedN = blockedRows(state, p).reduce((a, [, k]) => a + k, 0);
  const whole = (p.s === 'c' || p.s === 'n') && blockedN > 0 && blockedN === total(p);
  const why = whole ? PEDANE.blockedWhole : palletFermo(state, p.c);
  if (!why) return;
  return { card: { kind: 'fermo', title: why, why, code: p.c, n: total(p), ...(p.l ? { place: p.l } : {}) }, bip: 3, dopo: whole ? CELLA.readBlockedPlace : CELLA.readNewForFermo, reads: [{ ...last, code: p.c }], read: withRead(last, scan, 3, { why }), ...keep };
}

/** Unisce il passo dei pezzi P5/P6 con la lettura: la scansione va nell'azione, se c'è; altrimenti subito in coda. */
function mergePlanned(step: Step, last: PalletRead, scan: Scan, gesture: PalletRead[], order?: string): Step {
  const read = withRead(last, scan, step.bip, step.card.why ? { why: step.card.why } : {});
  // M4 (secondo giro): con l'avviso giallo (2 bip) il gesto resta aperto come con 1 bip, per il foglio PEDANA NUOVA.
  const out: Step = { ...step, reads: step.action ? [] : step.bip === 1 || step.card.warn ? gesture : [], ...(order ? { order } : {}) };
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

/**
 * Scritte della coda (revisione del reparto alla #89, 17/12/2026). Stanno qui e non in pedane-parole.ts perché sono
 * della sola coda dell'iPad. Prove: tests/rev89-r2-coda.test.ts.
 */
export const CODA = {
  /** 409 page-outdated: la pagina è di una versione vecchia del programma (riga 1). */
  outdated: 'Pagina non aggiornata: ricarica',
  reload: 'Ricarica',
  /** 401: l'accesso è scaduto (riga 7). */
  login: 'Accedi di nuovo',
  /** 5 risposte 409 senza stato di fila (riga 4). */
  stuck: 'Non riesco a salvare: ricarica',
  /** Sotto l'avviso della coda ferma: la scheda verde della pedana appena letta non è ancora salvata (correzione r2). */
  notSaved: (n: number) => n === 1 ? 'L’ultima lettura non è ancora salvata' : `Le ultime ${n} letture non sono ancora salvate`,
  /** Lettura leggera della versione senza risposta in 2 s (riga 14). */
  oldData: (s: number) => `Dati di ${s} s fa`,
  /** Memoria dell'iPad piena: la coda non si riesce a scrivere (quarto ricontrollo 89d, U1). */
  diskFull: 'Non riesco a salvare sull’iPad: tieni aperta questa pagina, non ricaricare',
  /** Prima di chiedere la ricarica: letture che non sono nella memoria dell'iPad e si perderebbero (U1). */
  lostOnReload: (n: number) => n === 1 ? 'Una lettura non è nella memoria dell’iPad: ricaricando si perde. Prima chiama l’ufficio' : `${n} letture non sono nella memoria dell’iPad: ricaricando si perdono. Prima chiama l’ufficio`,
  /** 400, 413, 422 senza la risposta del gestionale per NOT_ACCEPTED_AFTER volte di fila (U3). */
  notAccepted: 'Il gestionale non accetta questa lettura: chiama l’ufficio',
  retry: 'Riprova',
} as const;

/**
 * La riga della coda in fondo alla Cella. «Tutto mandato» solo con la coda vuota, niente in viaggio e nessuna lettura
 * nelle code delle altre schede (ricontrollo 89b, C1 riga 3; prova tests/rev89b-s2-coda.test.ts). Prima che la coda salvata
 * nell'iPad sia letta: uno spazio.
 */
export function queueLine(i: { ready: boolean; offline: boolean; waiting: number; others: number; inFlight?: boolean }): string {
  if (!i.ready) return '\u00a0';
  const n = Math.max(i.waiting, i.inFlight ? 1 : 0) + i.others;
  return i.offline ? CELLA.queueOffline(n) : n ? CELLA.queueWaiting(n) : CELLA.queueSent;
}

/**
 * Esito di un invio: ok; 409 con lo stato nuovo; rete persa (0) o errore del server (5xx); 401 accesso scaduto; rifiuto
 * vero (400, 403, 413, 422). `code` = codice del server (page-outdated: la pagina va ricaricata).
 */
export type SendResult = { ok: true; state?: State } | { ok: false; status: number; state?: State; error?: string; code?: string; odd?: number };
/**
 * Risposte 400, 413, 422 senza la risposta del gestionale (`odd`, lib/cella-net.ts) di fila: dopo queste la scheda dice
 * «Il gestionale non accetta questa lettura: chiama l'ufficio» al posto di «Rete assente». L'elemento resta in coda e si
 * riprova (quarto ricontrollo 89d, U3; prova tests/rev89d-u2-coda.test.ts, U3).
 */
export const NOT_ACCEPTED_AFTER = 20;
/** Rifiuti veri: l'elemento si toglie e la scheda dice perché. Ogni altro errore tiene l'elemento in coda. */
const REFUSED = new Set([400, 403, 413, 422]);
/** Al 5° 409 senza stato di fila la scheda dice «Non riesco a salvare: ricarica» (riga 4). */
export const STUCK_AFTER = 5;
/** Attesa dopo il k-esimo 409 senza stato di fila: 1, 2, 4, 8, 16 s, poi sempre 30 s (con base 1 s). Mai 0. */
export const conflictWait = (k: number, base: number) => Math.min(base * 2 ** Math.max(0, k - 1), base * 30);
export type Sender = (action: PalletAction, requestId: string) => Promise<SendResult>;
/**
 * Come ricalcolare un'azione dopo un 409, scritto come dati (resta nella memoria dell'iPad anche dopo una ricarica):
 * le letture del gesto (nuova compresa), l'ora, l'ordine del Foglio di carico e l'esito che l'iPad aveva mostrato.
 */
export type Redo = { reads: PalletRead[]; now: string; orderId?: string; type: PalletAction['type']; bip: 1 | 2 | 3 };
/** 409: stesso gesto sul nuovo stato; l'azione nuova solo se tipo ed esito restano gli stessi. */
export function recheckFrom(redo: Redo): (state: State) => PalletAction | undefined {
  return state => {
    const again = nextStep(state, redo.reads, { now: redo.now, ...(redo.orderId ? { orderId: redo.orderId } : {}) });
    return again.action?.type === redo.type && again.bip === redo.bip ? again.action : undefined;
  };
}
/**
 * Un elemento della coda: una lettura sola, oppure un'azione (con la sua lettura dentro). `qid` = il suo numero nella coda
 * (lo dà la coda quando entra e resta anche nella memoria dell'iPad): serve a togliere solo gli elementi che un'altra
 * scheda ha preso (ricontrollo 89b, C1). Non va al server.
 */
export type QueueItem =
  | { kind: 'read'; read: PalletRead; qid?: string }
  | { kind: 'action'; action: PalletAction; requestId?: string; retried?: boolean; redo?: Redo; recheck?: (state: State) => PalletAction | undefined; qid?: string };
let qidSeq = 0;
/** Numero di un elemento della coda: casuale (crypto) se c'è, altrimenti ora + contatore. */
const newQid = () => globalThis.crypto?.randomUUID?.() ?? `q-${Date.now().toString(36)}-${(++qidSeq).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const withQid = (it: QueueItem): QueueItem => (it.qid ? { ...it } : { ...it, qid: newQid() });
/** La coda come dati semplici (senza funzioni): quello che resta nell'iPad se la pagina si ricarica. */
export type QueueSnapshot = { items: QueueItem[]; batch?: { id: string; count: number }; at?: number };
export type QueueEvents = {
  /** Dopo ogni cambio della coda: lo stato da tenere nell'iPad (queueStore). */
  onSave?: (snap: QueueSnapshot) => void;
  /** Dopo un 409 su un'azione con esito diverso: la scheda nuova con 2 bip. */
  onConflict?: (state: State | undefined) => void;
  onError?: (error: string) => void;
  /** halt: coda ferma finché non si ricarica (outdated) o non si accede di nuovo (login); stuck: 5 conflitti senza stato di fila. */
  onChange?: (info: { waiting: number; offline: boolean; inFlight: boolean; halt?: Halt; stuck?: boolean; notAccepted?: boolean }) => void;
  /**
   * Gli elementi di questa coda che un'altra scheda ha preso (la scheda era ferma da oltre 1 minuto; queueStore.takenIds):
   * si tolgono solo quelli, gli elementi fatti dopo restano (ricontrollo 89b, C1). undefined = niente preso.
   */
  taken?: () => ReadonlySet<string> | undefined;
  /**
   * Memoria dell'iPad piena (queueStore.saved): la copia che una ricarica ritroverebbe. undefined = la memoria ha tutta
   * la coda. Con la copia la coda manda solo quello che una ricarica rimanderebbe uguale (stesso requestId, stesso
   * contenuto), altrimenti aspetta: niente effetto doppio (collaudo u2, difetto 1; tests/rev89d-u2-coda.test.ts).
   */
  saved?: () => QueueSnapshot | undefined;
};
export type Halt = 'outdated' | 'login';

/**
 * Coda dell'iPad: un salvataggio alla volta, in ordine. Le letture arrivate mentre un salvataggio è in viaggio partono
 * insieme nel successivo (un solo pallet.read con `earlier`, al massimo 50). Rete persa: le tiene e le manda al ritorno
 * (ognuna ha la sua ora vera). Un pacchetto già partito si ripete identico con lo stesso requestId (il server non fa
 * doppioni). 409 su pallet.read: si rimanda così com'è; 409 su un'azione: `recheck` sul nuovo stato e una sola
 * ripetizione con un nuovo requestId se l'esito è lo stesso, altrimenti onConflict.
 * Revisione del reparto alla #89 (tests/rev89-r2-coda.test.ts): 409 page-outdated e 401 fermano la coda senza togliere
 * niente (la pagina lo dice in grande); 409 senza stato = attesa crescente 1 s … 30 s, mai subito; un elemento esce solo
 * con ok, con un rifiuto vero (400, 403, 413, 422) o con la scheda «Il magazzino è cambiato».
 */
export class SaveQueue {
  private items: QueueItem[] = [];
  private busy = false;
  private offline = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private fails = 0;
  /** 409 senza stato di fila (attesa crescente, riga 4). */
  private conflicts = 0;
  /** Risposte 400/413/422 senza la risposta del gestionale di fila (U3). */
  private odd = 0;
  private halt: Halt | undefined;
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
  get halted() { return this.halt; }
  get stuck() { return this.conflicts >= STUCK_AFTER; }
  get notAccepted() { return this.odd >= NOT_ACCEPTED_AFTER; }

  /** Un'azione prende il suo requestId subito: si scrive nella memoria insieme all'azione (collaudo u2, difetto 1). */
  push(item: QueueItem) {
    const it = withQid(item);
    if (it.kind === 'action') it.requestId ??= this.newId();
    this.items.push(it); this.changed(); this.schedule(this.batchMs);
  }
  /** Riapertura della pagina: rimette in testa la coda salvata (stesso pacchetto, stessi requestId) e riparte subito. */
  restore(snap: QueueSnapshot) {
    if (!snap.items.length) return;
    if (snap.batch && !this.batch && snap.items[0]?.kind === 'read') this.batch = { ...snap.batch };
    this.items = [...snap.items.map(withQid), ...this.items];
    this.changed(); this.schedule(0);
  }
  /** Lo stato da salvare: niente funzioni (recheck si rifà da redo). */
  snapshot(): QueueSnapshot {
    const items = this.items.map(it => { if (it.kind !== 'action' || !it.recheck) return it; const { recheck: _r, ...rest } = it; return rest; });
    return { items, ...(this.batch ? { batch: { ...this.batch } } : {}) };
  }
  /**
   * Letture e azioni prese dalla coda di una scheda chiusa (queueStore.adopt, controllo ogni 20 s): in fondo. Le azioni
   * tengono il loro requestId; il pacchetto di letture già partito arriva chiuso (sealBatch) e ripete identico il suo,
   * le altre letture partono con requestId nuovi. Prova: tests/rev89-r2-coda.test.ts, «correzione r2».
   * Ogni elemento ripreso prende sempre un qid nuovo (terzo ricontrollo 89c, C1): con il qid vecchio, se questa scheda
   * l'aveva fra quelli «presi», save non lo scriveva e flush toglieva l'originale e la copia (perso in silenzio).
   * L'originale col qid vecchio, se è ancora qui, esce con takenIds: resta una copia sola. Prove:
   * tests/rev89c-t2-coda.test.ts, tests/rev89c-t2-proprieta.test.ts.
   */
  adopt(items: QueueItem[]) {
    if (!items.length) return;
    this.items.push(...items.map(it => ({ ...it, qid: newQid() })));
    this.changed(); this.schedule(0);
  }
  /** Rete tornata (evento online) o accesso rifatto: riparte subito. Una pagina vecchia resta ferma fino alla ricarica. */
  wake() {
    if (this.halt === 'outdated') return;
    this.halt = undefined; this.fails = 0;
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    this.changed(); this.schedule(0);
  }
  /** Aspetta che la coda sia vuota e niente sia in viaggio (per le prove). */
  async drain(limitMs = 5_000) { const end = Date.now() + limitMs; while ((this.items.length || this.busy) && Date.now() < end) await new Promise(r => setTimeout(r, 5)); }
  stop() { if (this.timer) clearTimeout(this.timer); this.timer = undefined; }

  private changed() {
    // Coda vuota e niente in viaggio: non c'è niente da mandare, quindi niente «Rete assente: 0» anche se gli elementi
    // sono usciti senza un ok (presi da un'altra scheda, rifiuto vero). Collaudo t2 89c, difetto 1; prova:
    // tests/rev89c-t2-correzione.test.ts, righe 15-16.
    if (!this.items.length && !this.busy) this.offline = false;
    this.events.onChange?.({ waiting: this.items.length, offline: this.offline, inFlight: this.busy, ...(this.halt ? { halt: this.halt } : {}), ...(this.stuck ? { stuck: true } : {}), ...(this.notAccepted ? { notAccepted: true } : {}) });
    this.events.onSave?.(this.snapshot());
  }
  private schedule(ms: number) {
    if (this.busy || this.timer || this.halt) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.flush(); }, ms);
  }

  /** Si può mandare: la memoria ha tutta la coda, oppure la copia lo rimanderebbe uguale, oppure non lo contiene. */
  private durable(job: { action: PalletAction; count: number; id: string }): boolean {
    const copy = this.events.saved?.();
    if (!copy) return true;
    const mine = new Set(this.items.slice(0, job.count).map(it => it.qid));
    if (!copy.items.some(it => it.qid && mine.has(it.qid))) return true;
    const again = headOf(copy);
    return !!again && again.id === job.id && JSON.stringify(again.action) === JSON.stringify(job.action);
  }

  /** Prossimo salvataggio: le letture in testa tutte insieme, oppure la prima azione da sola. */
  private next(): { action: PalletAction; count: number; id: string; item?: Extract<QueueItem, { kind: 'action' }> } | undefined {
    const first = this.items[0];
    if (!first) return;
    if (first.kind === 'action') return { action: first.action, count: 1, id: first.requestId ??= this.newId(), item: first };
    const reads: PalletRead[] = []; const qids: string[] = [];
    const max = this.batch?.count ?? PALLET_READS_MAX;
    // Memoria piena: il pacchetto nuovo prende solo letture scritte nella copia (o solo letture fuori dalla copia), così
    // una ricarica rifà lo stesso pacchetto con lo stesso numero (collaudo u2, difetto 1).
    const copy = this.batch ? undefined : this.events.saved?.();
    const inCopy = copy ? new Set(copy.items.flatMap(it => it.qid ? [it.qid] : [])) : undefined;
    const headIn = inCopy?.has(first.qid ?? '');
    for (const it of this.items) {
      if (it.kind !== 'read' || reads.length >= max) break;
      if (inCopy && inCopy.has(it.qid ?? '') !== headIn) break;
      reads.push(it.read); qids.push(it.qid ?? '');
    }
    this.batch ??= { id: batchId(qids), count: reads.length };
    return { action: readsAction(reads), count: reads.length, id: this.batch.id };
  }

  private async flush(): Promise<void> {
    if (this.busy || this.halt) return;
    const gone = this.items.length ? this.events.taken?.() : undefined;
    if (gone?.size) {
      // Un'altra scheda ha preso questa coda (la scheda era sospesa da oltre 1 minuto): quegli elementi li manda lei.
      // Qui si tolgono solo quelli; le letture e i gesti fatti dopo la presa restano e tornano nella memoria (C1).
      const keep = this.items.filter(it => !it.qid || !gone.has(it.qid));
      if (keep.length !== this.items.length) { this.items = keep; this.batch = undefined; }
      this.changed();
      if (!this.items.length) return;
    }
    const job = this.next();
    if (!job) return;
    this.busy = true; this.changed();
    if (!this.durable(job)) {
      // Memoria piena e quello che parte non è nella copia così com'è: una ricarica lo rimanderebbe con un altro requestId.
      // Si aspetta che la memoria si liberi (o la ricarica): niente effetto doppio (collaudo u2, difetto 1).
      this.busy = false; this.changed(); this.schedule(this.retryMs); return;
    }
    let res: SendResult;
    try { res = await this.send(job.action, job.id); }
    catch { res = { ok: false, status: 0 }; }
    this.busy = false;
    // Solo le risposte «strane» di fila contano (U3): qualsiasi altra risposta ricomincia da zero.
    this.odd = !res.ok && res.status === 0 && res.odd ? this.odd + 1 : 0;
    if (res.ok) {
      this.items.splice(0, job.count); this.offline = false; this.fails = 0; this.conflicts = 0; this.batch = undefined;
      this.changed(); if (this.items.length) this.schedule(0);
      return;
    }
    if (res.status === 409 && res.code === 'page-outdated') {
      // Pagina di una versione vecchia: niente si toglie e niente riparte finché non si ricarica (riga 1 e 2).
      this.halt = 'outdated'; this.changed(); return;
    }
    if (res.status === 401) {
      // Accesso scaduto: la coda resta, la pagina dice «Accedi di nuovo»; riparte con wake() o alla ricarica (riga 7).
      this.halt = 'login'; this.offline = false; this.changed(); return;
    }
    if (res.status === 409 && !res.state) {
      // 409 senza stato e senza codice: niente da ricalcolare; si riprova uguale con un'attesa crescente (riga 4).
      this.conflicts++; this.changed();
      this.schedule(conflictWait(this.conflicts, this.retryMs));
      return;
    }
    if (res.status === 0 || res.status >= 500 || !REFUSED.has(res.status) && res.status !== 409) {
      // Rete persa, risposta incerta o errore non previsto (408, 429…): si tiene tutto e si riprova uguale (stesso
      // requestId: il server non fa doppioni). Dopo NOT_ACCEPTED_AFTER risposte 400/413/422 senza la risposta del
      // gestionale di fila non è la rete: la scheda dice «Il gestionale non accetta questa lettura» (U3), e si riprova.
      this.offline = !this.notAccepted; this.fails++; this.changed();
      this.schedule(Math.min(this.retryMs * this.fails, 10_000));
      return;
    }
    if (res.status === 409) {
      this.conflicts = 0;
      // Letture: si rimandano così come sono, con lo stesso requestId e lo stesso pacchetto. Correzione finale 89d
      // (avversario finale, difetto 4; simulatore del collaudo u2, seme 50001 sequenza 56): con un requestId nuovo la
      // richiesta della scheda morta salvata dopo il 409 dava un effetto doppio. Il gestionale scrive la ricevuta solo
      // quando salva (lib/server/workspace.ts, commit): stesso requestId e stessa azione = già fatto, mai due volte.
      // Prove: tests/rev89d-fin-coda.test.ts, tests/rev89-r2-coda.test.ts «riga 5» e «correzione r2».
      if (!job.item || job.item.action.type === 'pallet.read') { this.changed(); this.schedule(0); return; }
      const recheck = job.item.recheck ?? (job.item.redo ? recheckFrom(job.item.redo) : undefined);
      const again = !job.item.retried && res.state ? recheck?.(res.state) : undefined;
      if (again) { this.items[0] = { ...job.item, action: again, requestId: this.newId(), retried: true }; this.changed(); this.schedule(0); return; }
      this.items.shift(); this.changed(); this.events.onConflict?.(res.state); if (this.items.length) this.schedule(0);
      return;
    }
    // Rifiuto vero del server (400, 403, 413, 422): l'elemento si toglie, la scheda dice perché.
    this.items.splice(0, job.count); this.batch = undefined; this.conflicts = 0; this.changed();
    this.events.onError?.(res.error ?? PEDANE.errRead);
    if (this.items.length) this.schedule(0);
  }
}

/**
 * Il numero di un pacchetto di letture si ricava dai qid delle sue letture: una ricarica che ritrova le stesse letture
 * rifà lo stesso numero anche se la memoria piena non l'aveva scritto (collaudo u2, difetto 1). Dopo un 409 il pacchetto
 * può ripartire con lo stesso numero: il gestionale scrive la ricevuta solo quando salva (lib/server/workspace.ts, commit).
 */
export function batchId(qids: string[]): string {
  const text = qids.join('|');
  let a = 0x811c9dc5, b = 0x9747b28c;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 15); }
  const hex = (x: number) => (x >>> 0).toString(16).padStart(8, '0');
  return `pacchetto-${hex(a)}${hex(b)}-${qids.length}`;
}
/** Il primo invio che la coda farebbe ripartendo da questa copia (come restore + next). */
function headOf(snap: QueueSnapshot): { id: string; action: PalletAction } | undefined {
  const first = snap.items[0];
  if (!first) return;
  if (first.kind === 'action') return first.requestId ? { id: first.requestId, action: first.action } : undefined;
  const max = snap.batch?.count ?? PALLET_READS_MAX;
  const reads: PalletRead[] = []; const qids: string[] = [];
  for (const it of snap.items) { if (it.kind !== 'read' || reads.length >= max) break; reads.push(it.read); qids.push(it.qid ?? ''); }
  return { id: snap.batch?.id ?? batchId(qids), action: readsAction(reads) };
}

/** Il salvataggio di un gruppo di letture: sempre questa forma, così lo stesso pacchetto ha lo stesso contenuto. */
function readsAction(reads: PalletRead[]): PalletAction {
  const read = reads[reads.length - 1];
  return reads.length > 1 ? { type: 'pallet.read', read, earlier: reads.slice(0, -1) } : { type: 'pallet.read', read };
}
/**
 * Coda di un'altra scheda con un pacchetto già partito (batch): quelle letture diventano un solo elemento con il loro
 * requestId e lo stesso contenuto. Se il server l'aveva salvato ma la risposta si era persa, lo riconosce e non fa la
 * riga doppia (proprietà 3; correzione r2, tests/rev89-r2-coda.test.ts).
 */
function sealBatch(snap: QueueSnapshot): QueueItem[] {
  if (!snap.batch) {
    // Senza batch scritto (memoria piena, collaudo u2 difetto 1) il pacchetto che l'altra scheda può aver mandato è
    // quello che una sua ricarica rifarebbe (headOf: stesse letture, numero ricavato dai qid): si chiude così, con quel
    // numero. Se non era partito, parte una volta sola. Prova: tests/rev89d-u2-coda.test.ts, «l'altra scheda».
    const run: QueueItem[] = [];
    for (const it of snap.items) { if (it.kind !== 'read' || run.length >= PALLET_READS_MAX) break; run.push(it); }
    const h = run.length && run.every(it => it.qid) ? headOf(snap) : undefined;
    return h ? [{ kind: 'action', action: h.action, requestId: h.id }, ...snap.items.slice(run.length)] : snap.items;
  }
  const n = snap.batch.count;
  const head = snap.items.slice(0, n);
  if (!n || head.length < n || head.some(it => it.kind !== 'read')) return snap.items;
  const reads = head.map(it => (it as Extract<QueueItem, { kind: 'read' }>).read);
  return [{ kind: 'action', action: readsAction(reads), requestId: snap.batch.id }, ...snap.items.slice(n)];
}

// ——— Stato vecchio (revisione 89, M2) ————————————————————————————————————————————————————————————————

/** Oltre questa età lo stato della Cella si controlla con la lettura leggera prima della scheda (riga 12). */
export const STALE_MS = 45_000;
/** La lettura leggera ha 2 s: poi si va con lo stato che c'è e il piccolo avviso «Dati di X s fa» (riga 14). */
export const LIGHT_MS = 2_000;
/** La lettura dello stato intero ha 3 s (intestazioni e corpo): una lettura non aspetta mai più di 2 + 3 s (C2). */
export const FULL_MS = 3_000;
/** Dopo una lettura leggera muta o in errore: 15 s, poi 30, poi 60 senza riprovare; le letture in mezzo non aspettano (C2). */
export const BACKOFF_MS = [15_000, 30_000, 60_000] as const;
export type Fresh = { state: State; version: number; at: number };
/** Memoria dei tentativi della Cella: fino a quando non riprovare, quanti di fila sono andati male, ricontrollo in corso. */
export type FreshGate = { until: number; fails: number; busy: boolean };
export const freshGate = (): FreshGate => ({ until: 0, fails: 0, busy: false });
export type FreshOpts = {
  gate?: FreshGate;
  /** Il ricontrollo in sottofondo ha letto uno stato valido: la pagina lo prende e toglie l'avviso. */
  later?: (live: Fresh) => void;
  fullMs?: number;
};
/** Ricontrollo in sottofondo dopo un errore veloce della lettura leggera: uno per gate (89c, gate del backoff). */
const gateTimers = new WeakMap<FreshGate, ReturnType<typeof setTimeout>>();
/** La pagina si chiude: niente ricontrollo in sottofondo. */
export function stopGate(gate: FreshGate) { const t = gateTimers.get(gate); if (t) clearTimeout(t); gateTimers.delete(gate); }
/**
 * Rete tornata (evento online) o invio riuscito: il backoff ricomincia da zero e la lettura dopo chiede la versione
 * (89c, G2 e G3; tests/rev89c-t2-rete.test.ts). Il ricontrollo in volo (busy) resta com'è.
 */
export function resetGate(gate: FreshGate) { gate.until = 0; gate.fails = 0; stopGate(gate); }
const LATE = Symbol('late');
async function within<T>(p: Promise<T>, ms: number): Promise<T | typeof LATE> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof LATE>(res => { timer = setTimeout(() => res(LATE), ms); });
  try { return await Promise.race([p, late]); } finally { clearTimeout(timer); }
}
/**
 * Prima di una scheda con uno stato più vecchio di 45 s: `light` legge solo la versione (GET /api/workspace/live); se è
 * cambiata `full` rilegge lo stato. Niente risposta in 2 s, errore o lettura fallita: lo stato che c'è, con `oldS` (secondi,
 * l'età vera dello stato) per l'avviso; il server ricontrolla comunque. Prova: tests/rev89-r2-posto.test.ts, righe 12-14.
 * Ricontrollo 89b, C2 (tests/rev89b-s2-fresh.test.ts): con `gate` una lettura andata male non si riprova per 15, 30, 60 s
 * (le letture in mezzo vanno subito con lo stato che c'è); la lettura rimasta in volo continua in sottofondo e, quando
 * risponde, `later` dà lo stato nuovo. Lo stato intero ha un tetto di 3 s.
 */
export async function freshLive(cur: Fresh, nowMs: number, light: () => Promise<number | undefined>, full: () => Promise<{ state: State; version: number } | undefined>, timeoutMs = LIGHT_MS, opts: FreshOpts = {}): Promise<{ live: Fresh; oldS?: number }> {
  if (nowMs - cur.at < STALE_MS) return { live: cur };
  const stale = { live: cur, oldS: Math.round((nowMs - cur.at) / 1000) };
  const gate = opts.gate;
  if (gate && (gate.busy || nowMs < gate.until)) return stale;
  const good = () => { if (gate) { gate.fails = 0; gate.until = 0; } };
  const bad = () => { if (gate) { gate.fails++; gate.until = nowMs + BACKOFF_MS[Math.min(gate.fails, BACKOFF_MS.length) - 1]; } };
  const isFull = (x: unknown): x is { state: State; version: number } => !!x && typeof x === 'object' && Number.isSafeInteger((x as { version?: unknown }).version) && !!(x as { state?: unknown }).state;
  /** La lettura rimasta in volo continua senza fermare le letture dopo. */
  const background = (work: () => Promise<Fresh | undefined>) => {
    if (!gate || !opts.later) return;
    gate.busy = true;
    void work().then(got => { if (got) { good(); opts.later?.(got); } }, () => undefined).finally(() => { gate.busy = false; });
  };
  const fullP = () => full().catch(() => undefined);
  const lightP = light().catch(() => undefined);
  const v = await within(lightP, timeoutMs);
  if (v === LATE) {
    bad();
    background(async () => {
      const v2 = await lightP;
      if (!Number.isSafeInteger(v2)) return;
      if (v2 === cur.version) return { ...cur, at: Date.now() };
      const got = await fullP();
      return isFull(got) ? { ...got, at: Date.now() } : undefined;
    });
    return stale;
  }
  if (!Number.isSafeInteger(v)) {
    bad();
    // Errore subito (rete assente): un ricontrollo in sottofondo alla fine del backoff, uno alla volta (89c, G1).
    if (gate && opts.later && !gate.busy && !gateTimers.has(gate)) {
      gateTimers.set(gate, setTimeout(() => {
        gateTimers.delete(gate);
        if (gate.busy) return;
        background(async () => {
          const v2 = await light().catch(() => undefined);
          if (!Number.isSafeInteger(v2)) return;
          if (v2 === cur.version) return { ...cur, at: Date.now() };
          const got = await fullP();
          return isFull(got) ? { ...got, at: Date.now() } : undefined;
        });
      }, Math.max(0, gate.until - nowMs)));
    }
    return stale;
  }
  if (v === cur.version) { good(); return { live: { ...cur, at: nowMs } }; }
  const pending = fullP();
  const got = await within(pending, opts.fullMs ?? FULL_MS);
  if (got === LATE) {
    bad();
    background(async () => { const g = await pending; return isFull(g) ? { ...g, at: Date.now() } : undefined; });
    return stale;
  }
  if (!isFull(got)) { bad(); return stale; }
  good();
  return { live: { ...got, at: nowMs } };
}

// ——— Coda salvata nell'iPad ————————————————————————————————————————————————————————————————————

/** Memoria del browser (localStorage) con quello che serve qui: si prova con una memoria finta. */
export type QueueDisk = { readonly length: number; key(i: number): string | null; getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
export const QUEUE_KEY = 'pedane-cella-coda:';
/** Una scheda che non aggiorna la sua coda da oltre 1 minuto è chiusa: la scheda nuova la prende in carico. */
export const QUEUE_ORPHAN_MS = 60_000;
/** Ogni quanto una scheda aperta con letture in attesa dice «ci sono ancora» (sotto QUEUE_ORPHAN_MS). */
export const QUEUE_ALIVE_MS = 20_000;

const str = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 200;
function validRead(x: unknown): x is PalletRead {
  const r = x as PalletRead | null;
  return !!r && typeof r === 'object' && str(r.at) && str(r.code);
}
function validItem(x: unknown): x is QueueItem {
  const it = x as Record<string, unknown> | null;
  if (!it || typeof it !== 'object') return false;
  if (it.kind === 'read') return validRead(it.read);
  if (it.kind !== 'action') return false;
  const a = it.action as { type?: unknown } | null;
  if (!a || typeof a !== 'object' || typeof a.type !== 'string' || !a.type.startsWith('pallet.')) return false;
  if (it.requestId !== undefined && !str(it.requestId)) return false;
  const redo = it.redo as Redo | undefined;
  return redo === undefined || (typeof redo === 'object' && Array.isArray(redo.reads) && redo.reads.every(validRead) && str(redo.now) && str(redo.type));
}
/** Solo una coda scritta da questa pagina entra: tutto il resto si ignora (memoria rovinata o di altro). */
function parseSnap(text: string | null): QueueSnapshot | undefined {
  if (!text) return;
  let x: unknown;
  try { x = JSON.parse(text); } catch { return; }
  const s = x as QueueSnapshot | null;
  if (!s || typeof s !== 'object' || !Array.isArray(s.items) || !s.items.every(validItem)) return;
  const batch = s.batch && str(s.batch.id) && Number.isSafeInteger(s.batch.count) && s.batch.count > 0 ? { id: s.batch.id, count: s.batch.count } : undefined;
  const items = s.items.map(it => { if (it.qid === undefined || str(it.qid)) return it; const { qid: _q, ...rest } = it; return rest as QueueItem; });
  return { items, ...(batch ? { batch } : {}), at: typeof s.at === 'number' ? s.at : 0 };
}

/** Segno «questa scheda è aperta» nella memoria dell'iPad, per id di scheda (claimTab). */
export const TAB_CLAIM_KEY = 'pedane-cella-scheda-viva:';
const TAB_SESSION_KEY = 'pedane-cella-scheda';
/** Nella sessione: la pagina con questo id non è riuscita a scrivere il segno (memoria piena). Si toglie con pagehide. */
const TAB_UNSIGNED_KEY = 'pedane-cella-scheda-senza-segno';
export type TabSession = { getItem(k: string): string | null; setItem(k: string, v: string): void };
/**
 * L'id della scheda per la sua coda (queueStore). Resta uguale alla ricarica (sessionStorage), ma una scheda duplicata
 * copia anche sessionStorage: con lo stesso id le due pagine scrivevano sulla stessa chiave e dopo una ricarica una
 * lettura si perdeva (collaudo t2 89c, difetto 2). Ora la pagina aperta tiene un segno con il suo numero di pagina;
 * la pagina lo toglie con pagehide (ricarica, chiusura) e lo rinfresca ogni 20 s. Se all'apertura l'id della sessione ha
 * il segno di un'altra pagina, fresco o vecchio (dal quarto ricontrollo 89d, U2: prima solo fresco), questa prende un id
 * nuovo. Una pagina uccisa senza pagehide e riaperta prende quindi un id nuovo: la sua coda vecchia si conta subito
 * (others) e si prende quando è ferma da 1 minuto.
 * Prove: tests/rev89c-t2-correzione.test.ts, righe 17-19; tests/rev89d-u2-coda.test.ts, U2.
 */
export function claimTab(session: TabSession | undefined, disk: QueueDisk, newId: () => string, now: () => number = Date.now) {
  const page = newId();
  const read = (id: string): { page?: unknown; at?: unknown } | undefined => {
    try { const x = JSON.parse(disk.getItem(TAB_CLAIM_KEY + id) ?? 'null'); return x && typeof x === 'object' ? x : undefined; } catch { return; }
  };
  // Il segno di un'altra pagina, fresco o vecchio: id nuovo. Con il segno vecchio la pagina può essere sospesa da oltre
  // 1 minuto (scheda duplicata di una scheda in sottofondo) e al risveglio riprende con il suo id: con lo stesso id le due
  // pagine scriverebbero sulla stessa chiave (quarto ricontrollo 89d, U2). La coda vecchia la prende comunque load/adopt.
  const other = (id: string) => { const c = read(id); return !!c && c.page !== page; };
  let id: string | null | undefined; let unsigned = false;
  try { id = session?.getItem(TAB_SESSION_KEY); unsigned = session?.getItem(TAB_UNSIGNED_KEY) === '1'; } catch { id = undefined; }
  // Memoria piena (collaudo u2, difetto 2): la pagina con questo id non ha potuto scrivere il segno e non ha fatto pagehide.
  // È ancora aperta (scheda duplicata) oppure è stata uccisa: id nuovo in tutti e due i casi; la coda vecchia la prende
  // load/adopt quando è ferma da 1 minuto. Prova: tests/rev89d-u2-coda.test.ts, «difetto 2».
  if (!id || other(id) || unsigned) {
    id = newId();
    try { session?.setItem(TAB_SESSION_KEY, id); } catch { /* sessionStorage vietata: id solo per questa pagina */ }
  }
  const tab = id;
  let signed: boolean | undefined;
  const mark = (ok: boolean) => { if (ok === signed) return; signed = ok; try { session?.setItem(TAB_UNSIGNED_KEY, ok ? '' : '1'); } catch { /* sessione vietata */ } };
  const refresh = () => { let ok = true; try { disk.setItem(TAB_CLAIM_KEY + tab, JSON.stringify({ page, at: now() })); } catch { ok = false; /* memoria piena o vietata */ } mark(ok); };
  refresh();
  return {
    id: tab,
    /** Ogni 20 s e al ritorno della pagina (pageshow). */
    refresh,
    /** pagehide: toglie il segno se è ancora il mio. */
    release() { try { if (read(tab)?.page === page) disk.removeItem(TAB_CLAIM_KEY + tab); } catch { /* memoria vietata */ } mark(true); },
  };
}

/**
 * La coda di una scheda nella memoria dell'iPad (collaudo P4, difetto 1). `save` a ogni cambio (coda vuota = chiave tolta);
 * `load` alla riapertura: la coda della stessa scheda (ricarica) più quelle delle schede chiuse da oltre 1 minuto, in
 * ordine di ora. Memoria vietata (Safari privato): nessun errore, la coda resta solo nella pagina come prima.
 * Memoria piena (quarto ricontrollo 89d, U1): la chiave non si toglie mai; resta la copia vecchia, senza gli elementi già
 * usciti dalla coda e con l'ora rinfrescata (scrivere meno non fa crescere la memoria). `full` lo dice alla pagina e
 * `unsaved` conta quello che non è nella memoria (si perderebbe con una ricarica). Prova: tests/rev89d-u2-coda.test.ts, U1.
 * Revisione del reparto alla #89 (M1): una scheda chiusa e riaperta entro 60 s ha un id nuovo, quindi la coda vecchia non
 * si prende all'apertura. La pagina chiama `adopt` ogni 20 s (prende le code ferme da oltre 1 minuto) e `others` le conta
 * finché non sono prese (niente «Tutto mandato»). `taken` = un'altra scheda ha preso la mia coda mentre ero sospesa;
 * `takenIds` dice quali elementi (C1 del ricontrollo 89b: si tolgono solo quelli).
 * Prove: tests/rev89-r2-coda.test.ts, righe 10 e 11; tests/rev89b-s2-coda.test.ts.
 */
export function queueStore(disk: QueueDisk, tab: string, now: () => number = Date.now) {
  const mine = QUEUE_KEY + tab;
  /** La mia coda è davvero scritta nella memoria (senza, Safari privato, non si parla mai di «presa»). */
  let written = false;
  /** I qid dell'ultima coda scritta: se la chiave sparisce, sono quelli che un'altra scheda ha preso (C1). */
  let writtenIds = new Set<string>();
  /**
   * Presi da un'altra scheda e non ancora tolti dalla coda (takenIds non ancora chiamato: coda ferma su «Accedi di nuovo»
   * o pagina vecchia, oppure un invio in viaggio). Non si riscrivono, ma le cose fatte dopo sì (correzione dopo il
   * collaudo s2, riga 13: prima restavano solo nella memoria della pagina e una «Ricarica» le perdeva).
   */
  let pending = new Set<string>();
  /** L'ultima scrittura della coda non è riuscita (memoria piena). */
  let full = false;
  const otherKeys = () => { const keys: string[] = []; for (let i = 0; i < disk.length; i++) { const k = disk.key(i); if (k?.startsWith(QUEUE_KEY) && k !== mine) keys.push(k); } return keys; };
  /** La chiave è sparita: quello che avevo scritto l'ha preso un'altra scheda. */
  const noticeTake = () => {
    if (!written || disk.getItem(mine) !== null) return;
    for (const id of writtenIds) pending.add(id);
    written = false; writtenIds = new Set();
  };
  return {
    key: mine,
    /** L'ultima scrittura della coda non è riuscita: la memoria dell'iPad è piena (U1). */
    get full() { return full; },
    /** Elementi della coda che non sono nella memoria dell'iPad: una ricarica li perderebbe (U1). */
    unsaved(snap: QueueSnapshot): number {
      if (!full) return 0;
      return snap.items.filter(it => !it.qid || !writtenIds.has(it.qid)).length;
    },
    save(snap: QueueSnapshot) {
      try {
        if (!snap.items.length) { written = false; writtenIds = new Set(); pending = new Set(); full = false; disk.removeItem(mine); return; }
        noticeTake();
        // Quello che ha preso un'altra scheda non si riscrive (niente doppioni); le cose nuove sì, subito.
        const keep = pending.size ? snap.items.filter(it => !it.qid || !pending.has(it.qid)) : snap.items;
        if (!keep.length) return;
        // Il pacchetto già partito era fra quelli presi (sono sempre in testa): l'altra scheda lo ripete col suo requestId.
        const { batch, ...rest } = snap;
        disk.setItem(mine, JSON.stringify({ ...rest, items: keep, ...(batch && keep.length === snap.items.length ? { batch } : {}), at: now() }));
        written = disk.getItem(mine) !== null;
        writtenIds = new Set(written ? keep.flatMap(it => it.qid ? [it.qid] : []) : []);
        full = false;
      } catch {
        // Memoria piena (U1): la chiave NON si toglie (una ricarica perderebbe le letture già scritte; 89c la toglieva).
        // Si riscrive la copia vecchia senza gli elementi già usciti dalla coda e con l'ora di adesso: è più corta, quindi
        // ci sta, e un'altra scheda non la prende mentre questa è aperta (niente effetto doppio). Se la scheda resta
        // sospesa oltre 1 minuto e un'altra la prende, al risveglio takenIds toglie quegli elementi (stessi qid).
        full = true;
        try {
          const old = written ? parseSnap(disk.getItem(mine)) : undefined;
          if (!old) return;
          const now_ = new Set(snap.items.flatMap(it => it.qid ? [it.qid] : []));
          const items = old.items.filter(it => it.qid && now_.has(it.qid));
          if (!items.length) { written = false; writtenIds = new Set(); disk.removeItem(mine); return; }
          // Il pacchetto già partito resta solo se è ancora tutto in testa, uguale.
          const head = old.batch ? old.items.slice(0, old.batch.count) : [];
          // E solo se è lo stesso pacchetto di adesso: un pacchetto vecchio già finito (409) ripartirebbe con il suo numero.
          const batch = old.batch && old.batch.id === snap.batch?.id && head.length === old.batch.count && head.every((it, i) => items[i] === it) ? { batch: old.batch } : {};
          disk.setItem(mine, JSON.stringify({ items, ...batch, at: now() }));
          writtenIds = new Set(items.flatMap(it => it.qid ? [it.qid] : []));
        } catch { /* nemmeno la copia più corta: resta quella di prima, intera */ }
      }
    },
    /** Memoria piena: la copia che una ricarica ritroverebbe (vuota se non c'è); undefined = la memoria ha tutta la coda. */
    saved(): QueueSnapshot | undefined {
      if (!full) return;
      try { return parseSnap(disk.getItem(mine)) ?? { items: [] }; } catch { return { items: [] }; }
    },
    /** Letture e azioni in attesa nelle code delle altre schede (aperte o chiuse). */
    others(): number {
      try { return otherKeys().reduce((n, k) => n + (parseSnap(disk.getItem(k))?.items.length ?? 0), 0); } catch { return 0; }
    },
    /** Prende (e toglie dalla memoria) le code delle schede ferme da oltre 1 minuto, in ordine di ora. */
    adopt(): QueueItem[] {
      // Memoria piena (89d, U1): non si prende niente; quello che si prende senza poterlo riscrivere si perderebbe a una
      // ricarica. Le code ferme restano nella memoria e si prendono quando questa scheda riesce di nuovo a scrivere.
      if (full) return [];
      try {
        const found: QueueSnapshot[] = [];
        for (const k of otherKeys()) {
          const snap = parseSnap(disk.getItem(k));
          if (!snap || now() - (snap.at ?? 0) < QUEUE_ORPHAN_MS) continue;
          found.push(snap); disk.removeItem(k);
        }
        return found.sort((a, b) => (a.at ?? 0) - (b.at ?? 0)).flatMap(sealBatch);
      } catch { return []; }
    },
    /** Ho letture in memoria ma la mia chiave non c'è più: l'ha presa un'altra scheda. */
    taken(): boolean {
      try { return pending.size > 0 || written && disk.getItem(mine) === null; } catch { return false; }
    },
    /**
     * Se un'altra scheda ha preso la mia coda: i qid di quello che ha preso (anche più prese di fila, finché la coda non
     * li ha tolti). Una volta detto, si dimenticano: la coda li toglie e la chiave si riscrive con quello che resta.
     * Ricontrollo 89b, C1; correzione dopo il collaudo s2, riga 13.
     */
    takenIds(): Set<string> | undefined {
      try {
        noticeTake();
        if (!pending.size) return;
        const ids = pending; pending = new Set();
        return ids;
      } catch { return; }
    },
    load(): QueueSnapshot | undefined {
      try {
        const found: { key: string; snap: QueueSnapshot }[] = [];
        const keys: string[] = [];
        for (let i = 0; i < disk.length; i++) { const k = disk.key(i); if (k?.startsWith(QUEUE_KEY)) keys.push(k); }
        for (const k of keys) {
          const snap = parseSnap(disk.getItem(k));
          if (!snap) continue;
          if (k !== mine && now() - (snap.at ?? 0) < QUEUE_ORPHAN_MS) continue; // scheda ancora aperta: è sua
          found.push({ key: k, snap });
        }
        if (!found.length) return;
        found.sort((a, b) => (a.key === mine ? -1 : b.key === mine ? 1 : (a.snap.at ?? 0) - (b.snap.at ?? 0)));
        // Il pacchetto già partito della prima coda resta `batch`; quelli delle altre arrivano chiusi (sealBatch).
        const out: QueueSnapshot = { items: found.flatMap((f, i) => i ? sealBatch(f.snap) : f.snap.items), ...(found[0].snap.batch ? { batch: found[0].snap.batch } : {}) };
        try { disk.setItem(mine, JSON.stringify({ ...out, at: now() })); } catch {
          // Memoria piena (89d, U1): la mia coda resta com'è e torna nella pagina; le code delle altre schede restano
          // nella memoria per un'altra volta (prenderle senza poterle riscrivere le perderebbe a una ricarica).
          const own = found.find(f => f.key === mine);
          if (!own) return;
          full = true; written = true; writtenIds = new Set(own.snap.items.flatMap(it => it.qid ? [it.qid] : []));
          return { items: own.snap.items, ...(own.snap.batch ? { batch: own.snap.batch } : {}) };
        }
        for (const f of found) if (f.key !== mine) disk.removeItem(f.key);
        written = true; writtenIds = new Set(out.items.flatMap(it => it.qid ? [it.qid] : []));
        return out;
      } catch { return; }
    },
  };
}

/** L'avviso «memoria piena» della Cella (cella-memoria-piena). */
export function showDiskFull(i: { diskFull: boolean; waiting: number; halt?: string; stuck?: boolean; notAccepted?: boolean }): boolean {
  // Con la scheda ferma che chiede «Ricarica» l'avviso «non ricaricare» non compare: due ordini opposti (collaudo u2,
  // difetto 3). Le letture che si perderebbero le dice la scheda ferma (cella-ferma-perse). Prova: rev89d-u2-coda, difetto 3.
  return i.diskFull && i.waiting > 0 && !i.halt && !i.stuck;
}
