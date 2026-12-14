/**
 * Conferma del carico (flusso di Teo del 14/12/2026, passo 5; progetto v4, pezzo F3). Il magazziniere riporta il foglio
 * firmato; l'ufficio lo copia nel gestionale riga per riga, R1, R2… nello stesso ordine del foglio (`sheetRows`).
 * Questo file è puro: dalla bozza della pagina all'azione `order.prepare` (o all'errore da mostrare), più gli elenchi che
 * la pagina mostra (lotti che si possono scegliere, ordini che perdono merce, scarto del cartone rotto). Le regole vere
 * restano nel dominio (`applyAction`): qui si fanno solo gli stessi controlli prima, per dirli con parole semplici.
 *
 * Una riga della bozza è quello che il magazziniere ha scritto sulla riga del foglio:
 * - `q`: cartoni presi del lotto scritto sul foglio (più del dovuto = cartoni in più, solo amministrazione);
 * - `other`: «Lotto diverso», il lotto preso davvero e quanti cartoni (solo amministrazione);
 * - `reason`/`note`: il motivo se mancano cartoni; con «Altro» e cartone rotto, `broken` e la risposta `later`.
 */
import { checkSheetCode, openBroken, openOrderLines, orderShipments, orderChoicePending, orderToProduceTotal, PREPARED_REASONS, stockIndex, swapLosers, type Action, type Lot, type Order, type OrderPrepared, type PreparedReason, type State } from './domain.ts';

/**
 * Mezzo proposto (F4, R2 della v4 e correzioni v4.1 punto 1): la funzione sta nel dominio, perché il server la usa quando
 * `load.vehicleId` manca; qui si riesporta per la pagina. Solo con «consegniamo noi»: mezzo del piano se attivo, altrimenti
 * l'unico mezzo attivo; ATP scaduto o senza scadenza = nessuna proposta e l'avviso (`vehicleProposal(...).warning`).
 */
export { proposedVehicle, vehicleProposal, type VehicleProposal } from './domain.ts';

export type ConfirmRole = 'amministrazione' | 'laboratorio';
export type RowDraft = {
  q: string;
  reason: PreparedReason | '';
  note: string;
  /** Lotto diverso: lotto preso e cartoni di quel lotto (testo del campo). */
  other?: { lotId: string; q: string };
  /** Cartone rotto sulla riga ridotta con «Altro»: true/false scelto; assente = si guarda la nota («rott…»). */
  broken?: boolean;
  /** «Il cliente lo vuole dopo?» (solo amministrazione). */
  later?: 'si' | 'no' | '';
  /** Cartoni in più: «cliente d'accordo». */
  agreed?: boolean;
};
export type ConfirmDraft = {
  rows: Record<string, RowDraft>;
  /** Codice del foglio scritto (4 caratteri). */
  sheet: string;
  closeRest: boolean;
  /** Casella «la merce passa a questo ordine» per gli ordini che la perdono. */
  accept: boolean;
  /** Solo per la pagina: dopo il primo «Salva» si mostrano tutti i problemi. */
  tried?: boolean;
};
export const emptyDraft = (): ConfirmDraft => ({ rows: {}, sheet: '', closeRest: false, accept: false });

/** Testi fissi (R4 v4 e fascicolo:178): uguali a quelli del dominio, così la pagina e il server dicono la stessa cosa. */
export const EXTRA_NOT_FREE_TEXT = 'Sono cartoni di altri ordini: toglili dal camion oppure segna da chiarire.';
export const lotInProductionText = (code: string) => `Il lotto ${code} è ancora in produzione: si carica solo merce di lavorazioni chiuse. Chiudi la lavorazione, falli partire dopo oppure segna da chiarire.`;
export const LAB_ONLY_ADMIN_TEXT = 'Lotto diverso e cartoni in più li riporta l’amministrazione: se non è chiaro, segna da chiarire.';

/** Righe aperte con il residuo, nell'ordine delle righe dell'ordine. */
export const openOf = (order: Order) => new Map(openOrderLines(order).map(l => [l.lotId, l.quantity - l.shipped]));
/** Riga di partenza della bozza: il foglio pieno. */
export const fullRow = (open: number): RowDraft => ({ q: String(open), reason: '', note: '' });
/** Bozza con tutte le righe aperte (quando si apre «Ci sono differenze»); le righe già scritte restano. */
export function fillDraft(draft: ConfirmDraft, order: Order): ConfirmDraft {
  const rows = { ...draft.rows };
  for (const [lotId, open] of openOf(order)) if (!rows[lotId]) rows[lotId] = fullRow(open);
  return { ...draft, rows };
}
/**
 * «Correggi la conferma»: la nuova conferma parte dalle righe di quella annullata (nota dell'osservatore v4). Le righe
 * ridotte tornano con quantità, motivo e nota; le altre piene.
 */
export function seedDraft(prepared: Pick<OrderPrepared, 'lines' | 'confirm'>): ConfirmDraft {
  const rows: Record<string, RowDraft> = {};
  for (const l of prepared.lines) rows[l.lotId] = { q: String(l.quantity), reason: l.quantity < l.open ? l.reason ?? '' : '', note: l.note ?? '' };
  return { ...emptyDraft(), rows, sheet: prepared.confirm?.sheet ?? '' };
}

const int = (text: string) => { const t = text.trim(); return /^\d{1,6}$/.test(t) ? Number(t) : NaN; };
/** La nota dice cartone rotto? (si può sempre cambiare con la casella). */
export const noteSaysBroken = (note: string) => /rott/i.test(note);
export const rowBroken = (row: RowDraft) => row.reason === 'altro' && (row.broken ?? noteSaysBroken(row.note));

/**
 * Codice del foglio (B7, R6): serve se dopo l'ultima partenza l'ordine ha ricevuto o rilasciato merce. blocked dice perché
 * non si salva: 'code' = manca il codice; 'reprint' = foglio vecchio o di un altro ordine (si ristampa e si ricontrolla).
 */
export function sheetStatus(order: Order, code: string): { need: boolean; check?: ReturnType<typeof checkSheetCode>; blocked?: 'code' | 'reprint' } {
  const lastOut = orderShipments(order).map(s => s.at).sort().at(-1) ?? '';
  const need = (order.log ?? []).some(e => e.at > lastOut);
  const c = code.trim();
  const check = c.length === 4 ? checkSheetCode(order, c) : undefined;
  const blocked = check?.status === 'reprint' ? 'reprint' as const : need && !check ? 'code' as const : undefined;
  return { need, ...(check ? { check } : {}), blocked };
}

/** Cartoni rotti decisi e non ancora scartati del lotto: il dominio li tiene fuori dalla merce (reservationIndex). */
const heldBroken = (state: State, lotId: string) => state.orders.flatMap(o => openBroken(o)).filter(b => b.lotId === lotId && !b.decide).reduce((t, b) => t + b.quantity, 0);
const unitOf = (state: State, lot: Lot) => state.products.find(p => p.id === lot.productId)?.unit ?? 'cartoni';

/** Lotto attivo in una lavorazione in corso dello stesso articolo (catena del freddo: si carica solo merce di lavorazioni chiuse). */
export const lotInProduction = (state: State, lot: Lot) => state.sessions.some(s => s.status === 'active' && s.productId === lot.productId && s.lotCode === lot.code);

export type LotChoice = { lot: Lot; free: number; inProduction: boolean };
/**
 * Lotti che si possono scegliere come «Lotto diverso»: stesso articolo, non scaduti, non resi in quarantena, con merce
 * non bloccata oppure ancora in produzione (si mostrano, ma non si possono scegliere: R4). In cima le scadenze più vicine
 * a quella del lotto scritto, poi i codici simili.
 */
export function lotChoices(state: State, lotId: string, today: string): LotChoice[] {
  const from = state.lots.find(l => l.id === lotId); if (!from) return [];
  const stock = stockIndex(state, today);
  const day = (iso: string) => iso ? Date.parse(iso) / 86_400_000 : 1e9;
  const shared = (a: string, b: string) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
  return state.lots
    .filter(l => l.id !== from.id && l.productId === from.productId && !l.returnRef && !(l.expiry && l.expiry < today) && (l.quantity - l.blocked > 0 || lotInProduction(state, l)))
    .map(lot => ({ lot, free: Math.max(0, stock.lot(lot.id).available), inProduction: lotInProduction(state, lot) }))
    .sort((a, b) => Math.abs(day(a.lot.expiry) - day(from.expiry)) - Math.abs(day(b.lot.expiry) - day(from.expiry)) || shared(b.lot.code, from.code) - shared(a.lot.code, from.code) || a.lot.code.localeCompare(b.lot.code));
}

/** Problema di una riga: testo, riga (R n) e, per R4, il codice con le strade da offrire. */
export type ConfirmProblem = { text: string; lotId?: string; code?: 'extra-not-free' | 'lot-in-production' | 'losers' | 'admin-only' | 'reprint' };
export type BuiltConfirm = {
  action: Extract<Action, { type: 'order.prepare' }>;
  /** Ordini che perdono merce con il lotto diverso (anteprima). */
  losers: ReturnType<typeof swapLosers>;
  /** Cartoni rotti decisi: dopo il salvataggio si apre lo scarto compilato. */
  brokenDecided: number;
  /** Il pronto lascia qualcosa (righe ridotte o da produrre): per la domanda «parte lo stesso?» della pagina. */
  partial: boolean;
};

/**
 * Bozza → azione. rowsLabel dà «R1»… per i messaggi. Tutti i problemi si raccolgono (la pagina li mostra sotto le righe),
 * l'azione c'è solo se non ce n'è nessuno.
 */
export function buildConfirm(state: State, order: Order, draft: ConfirmDraft, role: ConfirmRole, today: string, rowLabel: (lotId: string) => string = () => 'Riga'): { built?: BuiltConfirm; problems: ConfirmProblem[] } {
  const admin = role === 'amministrazione';
  const lots = new Map(state.lots.map(l => [l.id, l]));
  const stock = stockIndex(state, today);
  const problems: ConfirmProblem[] = [];
  const open = openOf(order);
  const swaps: { fromLotId: string; toLotId: string; quantity: number }[] = [];
  const extra = new Map<string, number>();
  const extraAgreed = new Map<string, boolean>();
  const extraFrom = new Map<string, { R: string; row: string }>();
  const lineQ = new Map<string, number>();
  const reasons = new Map<string, { reason: PreparedReason; note?: string }>();
  const broken: { lotId: string; quantity: number; later?: boolean; decide?: true }[] = [];
  const postOpen = new Map(open);
  for (const [lotId, residual] of open) {
    const row = draft.rows[lotId] ?? { q: '', reason: '', note: '' };
    const R = rowLabel(lotId); const lot = lots.get(lotId);
    let swapQ = 0;
    if (row.other) {
      const to = lots.get(row.other.lotId); const s = int(row.other.q);
      if (!admin) { problems.push({ text: `${R}: ${LAB_ONLY_ADMIN_TEXT}`, lotId, code: 'admin-only' }); continue; }
      if (!to) problems.push({ text: `${R}: scegli il lotto preso.`, lotId });
      else if (!Number.isFinite(s) || s < 1) problems.push({ text: `${R}: scrivi quanti cartoni del lotto ${to.code} sono stati presi.`, lotId });
      else {
        swapQ = Math.min(s, residual);
        const already = postOpen.get(to.id) ?? 0;
        const present = to.quantity - to.blocked - heldBroken(state, to.id);
        if (present < already + swapQ && lotInProduction(state, to)) problems.push({ text: lotInProductionText(to.code), lotId, code: 'lot-in-production' });
        else if (present < already + swapQ) problems.push({ text: `${R}: nel gestionale il lotto ${to.code} ha solo ${Math.max(0, present)} ${unitOf(state, to)} non bloccati: controlla il lotto preso.`, lotId });
        else {
          swaps.push({ fromLotId: lotId, toLotId: to.id, quantity: swapQ });
          postOpen.set(lotId, (postOpen.get(lotId) ?? 0) - swapQ); postOpen.set(to.id, already + swapQ);
          lineQ.set(to.id, (lineQ.get(to.id) ?? 0) + swapQ);
          if (s > residual) { extra.set(to.id, (extra.get(to.id) ?? 0) + s - residual); extraAgreed.set(to.id, row.agreed === true); extraFrom.set(to.id, { R, row: lotId }); }
        }
      }
    }
    const rest = residual - swapQ;
    const q = int(row.q);
    if (!Number.isFinite(q)) { problems.push({ text: `${R}: scrivi i cartoni presi del lotto ${lot?.code ?? 'scritto'} (0 se non è stato preso).`, lotId }); continue; }
    if (q > rest) {
      if (!admin) { problems.push({ text: `${R}: ${LAB_ONLY_ADMIN_TEXT}`, lotId, code: 'admin-only' }); continue; }
      extra.set(lotId, (extra.get(lotId) ?? 0) + q - rest); extraAgreed.set(lotId, row.agreed === true); extraFrom.set(lotId, { R, row: lotId });
      lineQ.set(lotId, (lineQ.get(lotId) ?? 0) + rest);
      continue;
    }
    lineQ.set(lotId, (lineQ.get(lotId) ?? 0) + q);
    if (q < rest) {
      // Con «il cliente non vuole il resto» una riga ridotta senza motivo prende «Il cliente ne vuole meno adesso».
      if (!row.reason && draft.closeRest) { lineQ.set(lotId, lineQ.get(lotId)!); continue; }
      if (!PREPARED_REASONS.includes(row.reason as PreparedReason)) { problems.push({ text: `${R}: mancano ${rest - q} cartoni, scegli il motivo.`, lotId }); continue; }
      const note = row.note.trim();
      if (row.reason === 'altro' && !note) { problems.push({ text: `${R}: con «Altro» scrivi il motivo.`, lotId }); continue; }
      reasons.set(lotId, { reason: row.reason as PreparedReason, ...(note ? { note: note.slice(0, 300) } : {}) });
      if (rowBroken(row)) {
        if (!admin) broken.push({ lotId, quantity: rest - q, decide: true });
        else if (row.later !== 'si' && row.later !== 'no') problems.push({ text: `${R}: cartone rotto, il cliente lo vuole dopo? Scegli Sì o No.`, lotId });
        else broken.push({ lotId, quantity: rest - q, later: row.later === 'si' });
      }
    }
  }
  // Cartoni in più: solo con «cliente d'accordo» e da merce libera (R4: altrimenti sono di altri ordini).
  for (const [lotId, q] of extra) {
    const { R, row } = extraFrom.get(lotId) ?? { R: rowLabel(lotId), row: lotId };
    const fromSwaps = swaps.filter(s => s.toLotId === lotId).reduce((t, s) => t + s.quantity, 0);
    const free = Math.max(0, stock.lot(lotId).available - fromSwaps);
    if (q > free) problems.push({ text: `${R}: ${EXTRA_NOT_FREE_TEXT}`, lotId: row, code: 'extra-not-free' });
    else if (!extraAgreed.get(lotId)) problems.push({ text: `${R}: ${q} cartoni in più del dovuto. Si salvano solo con «cliente d’accordo».`, lotId: row });
  }
  const losers = swaps.length ? swapLosers(state, order.id, swaps) : [];
  if (losers.length && !draft.accept) problems.push({ text: 'Questa conferma toglie merce ad altri ordini: spunta «La merce passa a questo ordine».', code: 'losers' });
  if (draft.closeRest && !admin) problems.push({ text: '«Il cliente non vuole il resto» lo segna l’amministrazione.', code: 'admin-only' });
  if (draft.closeRest && broken.some(b => b.later)) problems.push({ text: '«Il cliente non vuole il resto» e «lo vuole dopo» insieme: scegli una sola strada.' });
  const lines = [...postOpen].filter(([, o]) => o > 0).map(([lotId, o]) => {
    const quantity = Math.min(o, lineQ.get(lotId) ?? 0); const r = reasons.get(lotId);
    // Con «il cliente non vuole il resto» una riga ridotta senza motivo prende «Il cliente ne vuole meno adesso».
    const why = quantity < o ? r ?? (draft.closeRest ? { reason: 'cliente' as const } : undefined) : undefined;
    return { lotId, quantity, ...(why ?? {}) };
  });
  if (!problems.length && lines.every(l => !l.quantity) && !extra.size) problems.push({ text: 'Nel pronto serve almeno una riga con cartoni.' });
  if (problems.length) return { problems };
  const sheet = draft.sheet.trim().toUpperCase();
  const action: BuiltConfirm['action'] = {
    type: 'order.prepare', orderId: order.id, lines,
    ...(swaps.length ? { swaps } : {}),
    ...(losers.length ? { accept: losers.map(l => l.orderId) } : {}),
    ...(extra.size ? { extra: [...extra].map(([lotId, quantity]) => ({ lotId, quantity, agreed: true as const })) } : {}),
    ...(draft.closeRest ? { closeRest: true } : {}),
    ...(sheet.length === 4 ? { sheet } : {}),
    ...(broken.length ? { broken } : {}),
  };
  const partial = !draft.closeRest && (orderToProduceTotal(order) > 0 || lines.some(l => l.quantity < (postOpen.get(l.lotId) ?? 0)) || broken.some(b => b.later));
  return { built: { action, losers, brokenDecided: broken.filter(b => b.decide !== true).length, partial }, problems };
}

/** La pagina chiede «parte lo stesso?» prima di salvare (E1): stessa regola di sendPrepare. */
export function needsPartialConfirm(order: Order, partial: boolean): 'scelta' | 'tutto' | undefined {
  if (orderChoicePending(order)) return 'scelta';
  if (order.waitAll === true && partial) return 'tutto';
  return undefined;
}

/**
 * Scarti da registrare dopo la conferma (R7 v4): i cartoni rotti decisi dell'ordine, non ancora scartati. Il primo si
 * apre compilato; gli altri restano nelle mancanze («Scarto non registrato») finché non si registrano.
 */
export function brokenToScrap(order: Order, role: ConfirmRole) {
  if (role !== 'amministrazione') return [];
  return openBroken(order);
}
/** Scarto compilato del cartone rotto: lot.scrap con brokenOf. Con «da decidere» serve la risposta Sì/No. */
export function brokenScrapAction(order: Order, entry: { n: number; lotId: string; quantity: number; decide: boolean }, input: { responsible: string; reason: string; later?: 'si' | 'no' | '' }): { action?: Extract<Action, { type: 'lot.scrap' }>; error?: string } {
  if (!input.responsible.trim()) return { error: 'Scrivi chi registra lo scarto.' };
  if (entry.decide && input.later !== 'si' && input.later !== 'no') return { error: 'Il cliente lo vuole dopo? Scegli Sì o No.' };
  return { action: { type: 'lot.scrap', lotId: entry.lotId, quantity: entry.quantity, fromBlocked: false, reason: input.reason.trim() || brokenScrapReason(order, entry.n), responsible: input.responsible.trim(),
    brokenOf: { orderId: order.id, n: entry.n, ...(entry.decide ? { later: input.later === 'si' } : {}) } } };
}
export const brokenScrapReason = (order: Pick<Order, 'customer'>, n: number) => `Cartone rotto al carico: ordine ${order.customer}, uscita ${n}`;
