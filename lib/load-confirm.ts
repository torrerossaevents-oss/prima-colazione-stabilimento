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
import { atpExpiryDay, atpStatus, checkSheetCode, loadAtpWarning, LOAD_PALLET_KINDS, openBroken, openOrderLines, orderShipments, orderChoicePending, orderToProduceTotal, PREPARED_REASONS, stockIndex, swapLosers, vehicleProposal, type Action, type LoadInput, type LoadPallet, type LoadPalletKind, type Lot, type Order, type OrderPrepared, type PreparedReason, type State, type Vehicle, type VehicleProposal } from './domain.ts';
import { shipmentPalletPlan } from './pallet-config.ts';
import { palletRule, type PalletItem } from './pallet-plan.ts';
import { lotUnitsToCartons, unitsPerBoxOfLot } from './pallets-units.ts';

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
  /** Pedane e mezzo (F5). Assente = la conferma non manda le pedane (prove di prima); la pagina usa sempre withLoad. */
  load?: LoadDraft;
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
 * ridotte tornano con quantità, motivo e nota; le altre piene. Pedane, mezzo, EPAL e autista tornano dall'ultima versione
 * (F5): se le righe cambiano, le somme non tornano e la pagina lo dice («Come proposto» le rifà).
 */
export function seedDraft(prepared: Pick<OrderPrepared, 'lines' | 'confirm' | 'loads'>, state: Pick<State, 'lots' | 'products'>): ConfirmDraft {
  const rows: Record<string, RowDraft> = {};
  for (const l of prepared.lines) rows[l.lotId] = { q: String(l.quantity), reason: l.quantity < l.open ? l.reason ?? '' : '', note: l.note ?? '' };
  return { ...emptyDraft(), rows, sheet: prepared.confirm?.sheet ?? '', ...(prepared.loads?.length ? { load: loadDraftOf(state, prepared.loads.at(-1)!) } : {}) };
}

const int = (text: string) => { const t = text.trim(); return /^\d{1,6}$/.test(t) ? Number(t) : NaN; };
/** La nota dice cartone rotto? (si può sempre cambiare con la casella). */
export const noteSaysBroken = (note: string) => /rott/i.test(note);
export const rowBroken = (row: RowDraft) => row.reason === 'altro' && (row.broken ?? noteSaysBroken(row.note));

/**
 * Codice del foglio (B7, R6). Correzione giro 1 (osservatore): serve sempre, perché il carico si conferma solo dal foglio
 * stampato e firmato (passi 3-5 di Teo); il server lo rifiuta senza codice ('sheet-missing'). blocked dice perché non si
 * salva: 'code' = manca il codice; 'reprint' = foglio vecchio o di un altro ordine (si ristampa e si ricontrolla).
 */
export function sheetStatus(order: Order, code: string): { need: boolean; check?: ReturnType<typeof checkSheetCode>; blocked?: 'code' | 'reprint' } {
  const need = true;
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
 * a quella del lotto scritto, poi i codici simili. taken: cartoni di quel lotto già presi da altre righe della stessa
 * conferma (otherRowsTaken): «liberi» li toglie, così la riga dopo vede quelli davvero rimasti (collaudo A+B, F3).
 */
export function lotChoices(state: State, lotId: string, today: string, taken?: ReadonlyMap<string, number>): LotChoice[] {
  const from = state.lots.find(l => l.id === lotId); if (!from) return [];
  const stock = stockIndex(state, today);
  const day = (iso: string) => iso ? Date.parse(iso) / 86_400_000 : 1e9;
  const shared = (a: string, b: string) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
  return state.lots
    .filter(l => l.id !== from.id && l.productId === from.productId && !l.returnRef && !(l.expiry && l.expiry < today) && (l.quantity - l.blocked > 0 || lotInProduction(state, l)))
    .map(lot => ({ lot, free: Math.max(0, stock.lot(lot.id).available - (taken?.get(lot.id) ?? 0)), inProduction: lotInProduction(state, lot) }))
    .sort((a, b) => Math.abs(day(a.lot.expiry) - day(from.expiry)) - Math.abs(day(b.lot.expiry) - day(from.expiry)) || shared(b.lot.code, from.code) - shared(a.lot.code, from.code) || a.lot.code.localeCompare(b.lot.code));
}

/** Cartoni presi con «Lotto preso davvero» dalle righe della bozza diverse da lotId, per lotto (per lotChoices). */
export function otherRowsTaken(draft: Pick<ConfirmDraft, 'rows'>, lotId: string): Map<string, number> {
  const taken = new Map<string, number>();
  for (const [id, row] of Object.entries(draft.rows)) {
    if (id === lotId || !row.other?.lotId) continue;
    const q = int(row.other.q); if (Number.isFinite(q) && q > 0) taken.set(row.other.lotId, (taken.get(row.other.lotId) ?? 0) + q);
  }
  return taken;
}

/**
 * Problema di una riga: testo, riga (R n) e, per R4, il codice con le strade da offrire. 'not-enough': il lotto preso non
 * basta (anche contando le altre righe): si mostra subito, senza aspettare «Salva» (collaudo A+B, F3).
 */
export type ConfirmProblem = { text: string; lotId?: string; code?: 'extra-not-free' | 'lot-in-production' | 'losers' | 'admin-only' | 'reprint' | 'load' | 'not-enough' };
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
        else if (present < already + swapQ) problems.push({ text: `${R}: nel gestionale il lotto ${to.code} ha solo ${Math.max(0, present)} ${unitOf(state, to)} non bloccati${already > 0 ? ` e ${already} sono già in questo carico` : ''}: controlla il lotto preso.`, lotId, code: 'not-enough' });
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
  // Pedane e mezzo (F5): con la bozza delle pedane, le somme per lotto devono tornare con quello che parte.
  if (draft.load) {
    const res = buildLoad(state, order, draft.load, loadedOf(action), today);
    if (!res.load) return { problems: res.problems.map(text => ({ text, code: 'load' as const })) };
    action.load = res.load;
  }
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

/* ----- Pedane e mezzo della conferma (F5, progetto v4; R2 «un solo camion») ----- */

/**
 * Una riga di una pedana scritta a mano: lotto e cartoni (testo del campo), come sul foglio della pedana, anche per gli
 * articoli in confezioni (ricontrollo di chiusura, caso 5, 17/12/2026). buildLoad li riporta nell'unità delle righe.
 */
export type LoadRowDraft = { lotId: string; q: string };
export type LoadPalletDraft = { k: LoadPalletKind; r: LoadRowDraft[] };
/**
 * Bozza delle pedane: pallets assente = «Come proposto» (si rifà da sola quando cambiano le righe); vehicleId assente =
 * il mezzo proposto (proposedVehicle), '' = nessun mezzo scelto; epalOut assente = tante quante le pedane (ipotesi del
 * progetto v2, da confermare con Teo).
 */
export type LoadDraft = { pallets?: LoadPalletDraft[]; vehicleId?: string; epalOut?: string; driver?: string };
/** La pagina manda sempre le pedane: una bozza senza la parte delle pedane vale «Come proposto». */
export const withLoad = (draft: ConfirmDraft): ConfirmDraft => draft.load ? draft : { ...draft, load: {} };

/** Cartoni che partono per lotto: righe del pronto più cartoni in più (come la somma che fa il dominio). */
export function loadedOf(action: { lines?: { lotId: string; quantity: number }[]; extra?: { lotId: string; quantity: number }[] }): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of [...(action.lines ?? []), ...(action.extra ?? [])]) if (l.quantity > 0) m.set(l.lotId, (m.get(l.lotId) ?? 0) + l.quantity);
  return m;
}
/** Righe di «Tutto come da foglio»: tutto il residuo delle righe aperte. */
export const allOpenLines = (order: Order) => openOrderLines(order).map(l => ({ lotId: l.lotId, quantity: l.quantity - l.shipped }));

/**
 * Articoli e lotti per il pianificatore, in cartoni (collaudo di chiusura, difetto 2: le righe di un articolo in
 * confezioni sono in pezzi, la pedana si conta in cartoni; per eccesso, come cartons() di order-demand.ts). Con 1 unità
 * per cartone (articoli in CRT) i numeri sono quelli delle righe. Lotti per scadenza, come il foglio.
 * Prova: tests/load-confirm-confezioni.test.ts.
 */
function loadItems(state: Pick<State, 'lots' | 'products'>, loaded: Map<string, number>): PalletItem[] {
  const byProduct = new Map<string, PalletItem>();
  for (const [lotId, q] of loaded) {
    const lot = state.lots.find(l => l.id === lotId); const p = lot && state.products.find(x => x.id === lot.productId);
    if (!lot || !p || q <= 0) continue;
    const item = byProduct.get(p.id) ?? { productId: p.id, code: p.code, rule: palletRule(p), lots: [] };
    item.lots.push({ lotId, lot: lot.code, expiry: lot.expiry ?? '', cartons: lotUnitsToCartons(state, lotId, q, 'up') });
    byProduct.set(p.id, item);
  }
  const fefo = (a: { expiry: string; lot: string }, b: { expiry: string; lot: string }) => (a.expiry || '9999').localeCompare(b.expiry || '9999') || a.lot.localeCompare(b.lot);
  return [...byProduct.values()].map(i => ({ ...i, lots: [...i.lots].sort(fefo) })).sort((a, b) => a.code.localeCompare(b.code));
}

/**
 * Pedane proposte per quello che parte: le pedane scelte nell'ordine se valgono ancora, altrimenti la proposta
 * automatica (shipmentPalletPlan, come il foglio stampato), con i lotti FEFO. Le somme per lotto tornano sempre.
 */
export function proposeLoadPallets(state: State, order: Order, loaded: Map<string, number>): LoadPallet[] {
  const { plan } = shipmentPalletPlan(state, order, loadItems(state, loaded));
  // Le pedane si scrivono nell'unità delle righe (il dominio somma così): cartoni × pezzi per cartone, e l'ultimo
  // cartone del lotto, se incompleto, porta solo i pezzi rimasti. Le somme per lotto tornano sempre.
  const left = new Map(loaded);
  return plan.pallets.map(p => {
    const r: [string, number][] = [];
    for (const row of p.rows) {
      const q = Math.min(row.cartons * unitsPerBoxOfLot(state, row.lotId), left.get(row.lotId) ?? 0); if (q <= 0) continue;
      left.set(row.lotId, (left.get(row.lotId) ?? 0) - q);
      const same = r.find(x => x[0] === row.lotId); if (same) same[1] += q; else r.push([row.lotId, q]);
    }
    return { k: p.kind, r };
  }).filter(p => p.r.length);
}
/** Pedane → bozza con i numeri come sono (unità delle righe): usata dalle correzioni dopo la partenza (checkPallets). */
export const palletsDraftOf = (pallets: LoadPallet[]): LoadPalletDraft[] => pallets.map(p => ({ k: p.k, r: p.r.map(([lotId, q]) => ({ lotId, q: String(q) })) }));
/**
 * Pedane → bozza della conferma, in cartoni (caso 5 del ricontrollo di chiusura, 17/12/2026): per eccesso, come cartons()
 * di order-demand.ts, così 648 PZ da 12 = 54 e l'ultimo cartone incompleto conta 1. Con 1 per cartone = palletsDraftOf.
 * Prova: tests/load-confirm-confezioni.test.ts («campo in cartoni, salvataggio in pezzi»).
 */
export const palletsBoxDraftOf = (state: Pick<State, 'lots' | 'products'>, pallets: LoadPallet[]): LoadPalletDraft[] =>
  pallets.map(p => ({ k: p.k, r: p.r.map(([lotId, q]) => ({ lotId, q: String(lotUnitsToCartons(state, lotId, q, 'up')) })) }));
/** Bozza dall'ultima versione salvata (Correggi la conferma), con le pedane in cartoni. */
export function loadDraftOf(state: Pick<State, 'lots' | 'products'>, l: { pallets: LoadPallet[]; vehicleId?: string; epalOut?: number; driver?: string }): LoadDraft {
  return { pallets: palletsBoxDraftOf(state, l.pallets), ...(l.vehicleId ? { vehicleId: l.vehicleId } : {}), ...(l.epalOut !== undefined ? { epalOut: String(l.epalOut) } : {}), ...(l.driver ? { driver: l.driver } : {}) };
}

/** Frase delle somme sbagliate: la stessa del dominio (confirmLoad), così pagina e server dicono la stessa cosa. */
export const loadSumsText = (diffs: string[]) => `Le pedane non tornano con il carico confermato: ${diffs.join('; ')}.`;

/**
 * Somma di un lotto nell'unità del campo «Cartoni»: per gli articoli in confezioni got/want sono cartoni, per (pezzi per
 * cartone) e wantUnits dicono i pezzi; con 1 per cartone per e wantUnits mancano e i numeri sono quelli delle righe.
 */
export type LoadSum = { lotId: string; code: string; got: number; want: number; per?: number; wantUnits?: number };
export type VehicleChoice = { vehicle: Vehicle; atp: ReturnType<typeof atpStatus> };
export type BuiltLoad = {
  /** Pedane mostrate (proposte o scritte a mano, quelle che si leggono). */
  pallets: LoadPallet[];
  /** Le stesse pedane come bozza in cartoni, per «Pedane diverse dal foglio» (palletsBoxDraftOf). */
  boxDraft: LoadPalletDraft[];
  proposed: boolean;
  sums: LoadSum[];
  /** Mezzo: 'noi' con la proposta, 'ritira' nessun nostro mezzo, altrimenti senza proposta (ordini di prima). Mai obbligatorio: si chiede alla partenza. */
  vehicle: { mode: 'noi' | 'ritira' | 'facoltativo'; value: string; proposal: VehicleProposal; choices: VehicleChoice[] };
  epalOut: number | undefined;
  /** Avvisi che non fermano il salvataggio (pedana intera fuori regola, ATP del mezzo, più pedane dei posti del mezzo). */
  warnings: string[];
  problems: string[];
  /** Le pedane da mandare con order.prepare, solo senza problemi. */
  load?: LoadInput;
};

const whole = (text: string, max: number) => { const t = text.trim(); return /^\d{1,6}$/.test(t) && Number(t) <= max ? Number(t) : NaN; };

/**
 * Bozza delle pedane → pedane da mandare (o i problemi). Stessi controlli del dominio (confirmLoad), detti prima e con
 * le stesse parole: somme per lotto uguali a quello che parte, EPAL da 0 a 999. Il mezzo è facoltativo (si chiede alla partenza).
 */
export function buildLoad(state: State, order: Order, draft: LoadDraft, loaded: Map<string, number>, today: string): BuiltLoad {
  const lots = new Map(state.lots.map(l => [l.id, l]));
  const code = (lotId: string) => lots.get(lotId)?.code ?? '(lotto archiviato)';
  const problems: string[] = [];
  const proposed = !draft.pallets;
  let pallets: LoadPallet[];
  if (draft.pallets) {
    pallets = [];
    if (!draft.pallets.length) problems.push('Scrivi almeno una pedana.');
    draft.pallets.forEach((p, i) => {
      const where = `P${i + 1}`; const r: [string, number][] = [];
      if (!LOAD_PALLET_KINDS.includes(p.k)) problems.push(`${where}: scegli intera, resto o mista.`);
      if (!p.r.length) problems.push(`${where} è vuota: scrivi un lotto oppure togli la pedana.`);
      for (const row of p.r) {
        if (!row.lotId) { problems.push(`${where}: scegli il lotto.`); continue; }
        const q = whole(row.q, 99_999);
        if (!Number.isFinite(q) || q < 1) { problems.push(`${where}: scrivi i cartoni del lotto ${code(row.lotId)}.`); continue; }
        if (r.some(x => x[0] === row.lotId)) { problems.push(`${where}: lotto ${code(row.lotId)} scritto due volte, scrivilo una volta sola.`); continue; }
        r.push([row.lotId, q]);
      }
      pallets.push({ k: p.k, r });
    });
  } else pallets = proposeLoadPallets(state, order, loaded);
  if (draft.pallets && pallets.length > 99) problems.push('Pedane: da 1 a 99.');
  // Somme per lotto nell'unità del campo (cartoni), nell'ordine delle righe che partono, poi i lotti scritti in più.
  // Proposta: righe nell'unità delle righe, si contano i cartoni per eccesso riga per riga (solo l'ultima è incompleta).
  const per = (lotId: string) => unitsPerBoxOfLot(state, lotId);
  const got = new Map<string, number>();
  for (const p of pallets) for (const [lotId, q] of p.r) got.set(lotId, (got.get(lotId) ?? 0) + (draft.pallets ? q : lotUnitsToCartons(state, lotId, q, 'up')));
  const sums: LoadSum[] = [...new Set([...loaded.keys(), ...got.keys()])].map(lotId => {
    const units = loaded.get(lotId) ?? 0; const k = per(lotId);
    return { lotId, code: code(lotId), got: got.get(lotId) ?? 0, want: lotUnitsToCartons(state, lotId, units, 'up'), ...(k > 1 ? { per: k, wantUnits: units } : {}) };
  });
  const diffs = sums.filter(x => x.got !== x.want);
  if (!problems.length && diffs.length) problems.push(loadSumsText(diffs.map(x => `${x.code} ${x.got} invece di ${x.want}${x.per ? (x.want === 1 ? ' cartone' : ' cartoni') : ''}`)));
  // Cartoni scritti → unità delle righe, come la proposta: cartoni × pezzi per cartone, e l'ultimo cartone del lotto
  // (nell'ordine delle pedane) porta solo i pezzi rimasti. Se i cartoni non tornano c'è già il problema e i cartoni restano
  // interi, così l'avviso della pedana intera conta i cartoni scritti.
  if (draft.pallets) {
    const left = new Map(loaded);
    pallets = pallets.map(p => ({ k: p.k, r: p.r.map(([lotId, q]) => {
      const units = diffs.length ? q * per(lotId) : Math.min(q * per(lotId), left.get(lotId) ?? 0); left.set(lotId, (left.get(lotId) ?? 0) - units);
      return [lotId, units] as [string, number];
    }) }));
  }
  // Mezzo (R2 v4, correzioni v4.1 punto 1): proposto solo con «consegniamo noi»; mai da un'uscita passata.
  const mode = order.delivery === 'noi' ? 'noi' as const : order.delivery === 'ritira' ? 'ritira' as const : 'facoltativo' as const;
  const proposal = vehicleProposal(state, order, today);
  const choices = (state.vehicles ?? []).filter(v => v.active).map(vehicle => ({ vehicle, atp: atpStatus(vehicle, today) }));
  const value = mode === 'ritira' ? '' : draft.vehicleId ?? proposal.vehicleId ?? '';
  // Revisione del reparto 17/12 (PR #77, punto 4): il mezzo e l'ATP si chiedono solo alla partenza; qui sono avvisi.
  const chosen = choices.find(c => c.vehicle.id === value);
  if (value && !chosen) problems.push('Mezzo non trovato o disattivato.');
  const vehicleWarnings = [...(mode === 'noi' && !value && proposal.warning ? [proposal.warning] : []), ...(chosen ? [loadAtpWarning(chosen.vehicle, today)].filter((w): w is string => Boolean(w)) : [])];
  // EPAL consegnate: di base tante quante le pedane.
  const epalText = draft.epalOut ?? String(pallets.length);
  const epalOut = epalText.trim() === '' ? undefined : whole(epalText, 999);
  if (epalOut !== undefined && !Number.isFinite(epalOut)) problems.push('EPAL consegnate: un numero intero da 0 a 999.');
  const driver = mode === 'ritira' ? '' : (draft.driver ?? '').trim().slice(0, 60);
  // Avvisi: gli stessi del dominio per la pedana intera, più i posti del mezzo.
  const warnings: string[] = [];
  pallets.forEach((p, i) => {
    if (p.k !== 'intera' || !p.r.length) return;
    const products = [...new Set(p.r.map(([lotId]) => lots.get(lotId)?.productId))];
    if (products.length > 1) { warnings.push(`P${i + 1} intera con più articoli: controlla il foglio.`); return; }
    const product = state.products.find(y => y.id === products[0]); if (!product) return;
    const per = palletRule(product).perPallet; const total = p.r.reduce((t, [lotId, q]) => t + lotUnitsToCartons(state, lotId, q, 'up'), 0);
    if (total !== per) warnings.push(`P${i + 1} intera con ${total} cartoni, la pedana di ${product.code} è di ${per}.`);
  });
  warnings.push(...vehicleWarnings);
  if (chosen && pallets.length > chosen.vehicle.slots) warnings.push(`Il ${chosen.vehicle.name} ha ${chosen.vehicle.slots} posti pedana: le pedane sono ${pallets.length}.`);
  const load: LoadInput | undefined = problems.length ? undefined : {
    pallets, ...(value ? { vehicleId: value } : {}), ...(epalOut !== undefined ? { epalOut } : {}), ...(driver ? { driver } : {}),
  };
  const boxDraft = draft.pallets ?? palletsBoxDraftOf(state, pallets);
  return { pallets, boxDraft, proposed, sums, vehicle: { mode, value, proposal, choices }, epalOut: Number.isFinite(epalOut) ? epalOut : undefined, warnings, problems, ...(load ? { load } : {}) };
}

/**
 * Pulsante spento per le pedane (criterio F5): la pagina spegne il salvataggio quando le righe sono a posto ma le
 * pedane no. Restituisce i problemi da mostrare (vuoto = si può salvare).
 */
export function loadBlockers(state: State, order: Order, draft: ConfirmDraft, role: ConfirmRole, today: string): string[] {
  const d = withLoad(draft);
  const { built, problems } = buildConfirm(state, order, d, role, today);
  if (built) return [];
  return problems.every(p => p.code === 'load') ? problems.map(p => p.text) : [];
}

/**
 * Bozza della conferma nel browser (collaudo A+B, difetto F3 «bozza solo in memoria»): chi riporta un foglio lungo non perde
 * quanto scritto se la pagina si ricarica. Si salva a ogni modifica (localStorage, per ordine) e si riprende solo se l'ordine
 * è lo stesso di allora (stesso codice del foglio) e non sono passate 12 ore; dopo un salvataggio riuscito si cancella.
 * Nessuna chiamata al server: anche in modalità prova. storage assente (server, prove) = niente.
 */
export const DRAFT_STORE_PREFIX = 'pc-conferma-bozza:';
export const DRAFT_STORE_MAX_MS = 12 * 3600_000;
type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export function draftIsEmpty(d: ConfirmDraft): boolean {
  return !Object.keys(d.rows).length && !d.sheet.trim() && !d.load && !d.closeRest && !d.accept;
}
export function storeDraft(storage: DraftStorage | undefined, orderId: string, sig: string, draft: ConfirmDraft, diff: boolean, now: number): void {
  if (!storage) return;
  try {
    if (draftIsEmpty(draft)) { storage.removeItem(DRAFT_STORE_PREFIX + orderId); return; }
    const { tried: _tried, ...rest } = draft; void _tried;
    storage.setItem(DRAFT_STORE_PREFIX + orderId, JSON.stringify({ sig, at: now, diff, draft: rest }));
  } catch { /* solo promemoria: memoria piena o vietata */ }
}
export function readStoredDraft(storage: DraftStorage | undefined, orderId: string, sig: string, now: number): { draft: ConfirmDraft; diff: boolean } | undefined {
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(DRAFT_STORE_PREFIX + orderId); if (!raw) return undefined;
    const x = JSON.parse(raw) as { sig?: unknown; at?: unknown; diff?: unknown; draft?: Partial<ConfirmDraft> };
    const d = x.draft;
    const fresh = typeof x.at === 'number' && now - x.at >= 0 && now - x.at <= DRAFT_STORE_MAX_MS;
    const ok = x.sig === sig && fresh && d && typeof d === 'object' && d.rows && typeof d.rows === 'object' && !Array.isArray(d.rows) && typeof d.sheet === 'string'
      && Object.values(d.rows).every(r => r && typeof r === 'object' && typeof r.q === 'string' && typeof r.reason === 'string' && typeof r.note === 'string')
      && (d.load === undefined || (typeof d.load === 'object' && d.load !== null && !Array.isArray(d.load)));
    if (!ok) { storage.removeItem(DRAFT_STORE_PREFIX + orderId); return undefined; }
    const draft: ConfirmDraft = { rows: d.rows!, sheet: d.sheet!, closeRest: d.closeRest === true, accept: d.accept === true, ...(d.load ? { load: d.load } : {}) };
    return draftIsEmpty(draft) ? undefined : { draft, diff: x.diff === true };
  } catch { return undefined; }
}
export function clearStoredDraft(storage: DraftStorage | undefined, orderId: string): void {
  try { storage?.removeItem(DRAFT_STORE_PREFIX + orderId); } catch { /* niente */ }
}
/** localStorage del browser, se c'è. */
export function browserDraftStorage(): DraftStorage | undefined {
  try { return typeof localStorage === 'undefined' ? undefined : localStorage; } catch { return undefined; }
}
