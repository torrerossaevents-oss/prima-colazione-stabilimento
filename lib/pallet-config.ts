/**
 * Configuratore delle pedane (decisione di Teo dell'11/12/2026: «metti il configuratore di pedane quando fai l'ordine.
 * per esempio se è un misto metti quali prodotti metti o solo il codice che lo trova»). Calcolo puro, senza letture dal
 * server: lo usano il nuovo ordine, la scheda dell'ordine e, dopo, scheda di carico, cartelli, partenza e calendario.
 * - L'ordine salva le pedane per articolo e senza lotto (Order.pallets); assente = proposta automatica (palletPlan).
 * - Quando si stampa, i lotti in ordine FEFO riempiono le pedane scelte nell'ordine del loro numero.
 * - Le pedane scelte valgono finché i cartoni per articolo sono quelli da spedire: dopo un'uscita parziale o un pronto
 *   ridotto i calcoli tornano automatici e lo dicono (stale). Nessun pezzo le cancella da solo.
 * - Cartoni da spedire: prima del pronto le righe aperte più il da produrre (come orderPalletNeed); con il pronto le righe
 *   del pronto. Scheda dell'ordine (orderPalletsInfo) e uscita (shipmentPalletPlan) li confrontano allo stesso modo.
 */
import { allocateFefo, orderPalletNeed, orderPalletsText, orderPalletProblems, type Order, type OrderPallet, type OrderPalletNeed, type OrderPalletProblem, type State } from './domain.ts';
import { palletPlan, palletRule, type Pallet, type PalletItem, type PalletLayer, type PalletPlan, type PalletRow } from './pallet-plan.ts';

type Source = Pick<State, 'products' | 'lots'>;

/**
 * Articoli e lotti da mettere sulle pedane: 'aperte' = cartoni ancora da spedire, cioè righe aperte più il da produrre
 * (gli stessi cartoni di orderPalletNeed); 'pronto' = righe del pronto (gli ordini pronti di prima, senza righe, usano le
 * aperte). Il da produrre è un lotto senza codice (lotId e lot vuoti, senza scadenza), quindi in fondo all'articolo.
 * Per articolo in ordine di codice, lotti per scadenza (FEFO) come il foglio.
 */
export function itemsOfOrder(state: Source, order: Order, source: 'aperte' | 'pronto'): PalletItem[] {
  const lots = new Map(state.lots.map(l => [l.id, l]));
  const products = new Map(state.products.map(p => [p.id, p]));
  const open = !(source === 'pronto' && order.prepared);
  const lines = open
    ? order.lines.map(l => ({ productId: lots.get(l.lotId)?.productId, lotId: l.lotId, quantity: l.quantity - l.shipped }))
    : order.prepared!.lines.map(l => ({ productId: lots.get(l.lotId)?.productId, lotId: l.lotId, quantity: l.quantity }));
  if (open) for (const x of order.toProduce ?? []) lines.push({ productId: x.productId, lotId: '', quantity: x.quantity });
  const byProduct = new Map<string, PalletItem>();
  for (const line of lines) {
    const lot = line.lotId ? lots.get(line.lotId) : undefined; const p = line.productId ? products.get(line.productId) : undefined;
    if ((line.lotId && !lot) || !p || line.quantity <= 0) continue;
    const cartons = p.unit === 'CRT' || p.unitsPerBox <= 1 ? line.quantity : Math.floor(line.quantity / p.unitsPerBox);
    if (cartons <= 0) continue;
    const item = byProduct.get(p.id) ?? { productId: p.id, code: p.code, rule: palletRule(p), lots: [] };
    const same = item.lots.find(x => x.lotId === line.lotId);
    if (same) same.cartons += cartons; else item.lots.push({ lotId: line.lotId, lot: lot?.code ?? '', expiry: lot?.expiry ?? '', cartons });
    byProduct.set(p.id, item);
  }
  const fefo = (a: { expiry: string; lot: string }, b: { expiry: string; lot: string }) => (a.expiry || '9999').localeCompare(b.expiry || '9999') || a.lot.localeCompare(b.lot);
  return [...byProduct.values()].map(i => ({ ...i, lots: [...i.lots].sort(fefo) })).sort((a, b) => a.code.localeCompare(b.code));
}

/** Pedane di un piano (anche automatico) → pedane per articolo, come le salva l'ordine. */
function toOrderPallets(plan: PalletPlan): OrderPallet[] {
  return plan.pallets.map(p => {
    const items: { productId: string; cartons: number }[] = [];
    for (const r of p.rows) { const same = items.find(x => x.productId === r.productId); if (same) same.cartons += r.cartons; else items.push({ productId: r.productId, cartons: r.cartons }); }
    return { items };
  });
}

/** Articoli «senza lotto» del bisogno dell'ordine: un solo lotto finto per articolo, con i cartoni da spedire. */
function needItems(state: Source, need: OrderPalletNeed): PalletItem[] {
  const products = new Map(state.products.map(p => [p.id, p]));
  return [...need].filter(([, n]) => n.cartons > 0).map(([productId, n]) => ({ productId, code: n.code, rule: palletRule(products.get(productId) ?? {}), lots: [{ lotId: '', lot: '', expiry: '', cartons: n.cartons }] }));
}

/** Proposta automatica: la stessa palletPlan di schermo e carta, per articolo e senza lotto. */
export function proposeOrderPallets(state: Source, need: OrderPalletNeed): OrderPallet[] {
  return toOrderPallets(palletPlan(needItems(state, need)));
}

/** Cartoni per articolo di una lista di pedane o di articoli. */
const cartonsByProduct = (pallets: OrderPallet[]) => { const m = new Map<string, number>(); for (const p of pallets) for (const x of p.items) m.set(x.productId, (m.get(x.productId) ?? 0) + x.cartons); return m; };
const itemCartons = (items: PalletItem[]) => { const m = new Map<string, number>(); for (const i of items) m.set(i.productId, (m.get(i.productId) ?? 0) + i.lots.reduce((t, l) => t + Math.max(0, l.cartons), 0)); return m; };
const sameCartons = (a: Map<string, number>, b: Map<string, number>) => {
  const keys = new Set([...a.keys(), ...b.keys()]);
  for (const k of keys) if ((a.get(k) ?? 0) !== (b.get(k) ?? 0)) return false;
  return true;
};

/**
 * Piano delle pedane scelte, con la stessa forma di palletPlan: per ogni articolo i lotti (FEFO) riempiono le sue pedane
 * in ordine di numero; kind 'intera' (un articolo, pedana piena), 'strati' (un articolo, meno), 'mista' (più articoli);
 * prima gli strati pieni di ogni articolo, poi gli sciolti insieme in cima. Numerazione nell'ordine delle pedane scelte.
 */
export function configuredPlan(state: Source, pallets: OrderPallet[], items: PalletItem[]): PalletPlan {
  const products = new Map(state.products.map(p => [p.id, p]));
  const merged = new Map<string, { item: PalletItem; left: number[] }>();
  for (const i of items) {
    const into = merged.get(i.productId);
    if (!into) { merged.set(i.productId, { item: { ...i, lots: i.lots.map(l => ({ ...l })) }, left: i.lots.map(l => Math.max(0, l.cartons)) }); continue; }
    for (const l of i.lots) { const k = into.item.lots.findIndex(x => x.lotId === l.lotId); if (k >= 0) into.left[k] += Math.max(0, l.cartons); else { into.item.lots.push({ ...l }); into.left.push(Math.max(0, l.cartons)); } }
  }
  const take = (productId: string, count: number): PalletRow[] => {
    const m = merged.get(productId); const rows: PalletRow[] = [];
    if (!m) return rows;
    for (let k = 0; k < m.item.lots.length && count > 0; k++) {
      const n = Math.min(m.left[k], count); if (n <= 0) continue;
      const l = m.item.lots[k];
      rows.push({ productId, code: m.item.code, lotId: l.lotId, lot: l.lot, expiry: l.expiry, cartons: n });
      m.left[k] -= n; count -= n;
    }
    return rows;
  };
  const out: Pallet[] = pallets.map((p, i) => {
    const entries = p.items.map(x => { const pr = products.get(x.productId); return { ...x, code: pr?.code ?? merged.get(x.productId)?.item.code ?? '—', rule: palletRule(pr ?? {}) }; });
    const full: PalletLayer[] = entries.flatMap(e => Array.from({ length: Math.floor(e.cartons / e.rule.perLayer) }, () => ({ code: e.code, cartons: e.rule.perLayer, full: true })));
    const loose: PalletLayer[] = entries.filter(e => e.cartons % e.rule.perLayer).map(e => ({ code: e.code, cartons: e.cartons % e.rule.perLayer, full: false }));
    const cartons = entries.reduce((t, e) => t + e.cartons, 0);
    const kind: Pallet['kind'] = entries.length > 1 ? 'mista' : entries.length && cartons === entries[0].rule.perPallet ? 'intera' : 'strati';
    return { index: i + 1, kind, cartons, layers: [...full, ...loose], rows: entries.flatMap(e => take(e.productId, e.cartons)) };
  });
  const used = new Set(pallets.flatMap(p => p.items.map(x => x.productId)));
  return {
    pallets: out, count: out.length, full: out.filter(p => p.kind === 'intera').length,
    cartons: out.reduce((t, p) => t + p.cartons, 0),
    loose: out.reduce((t, p) => t + p.layers.filter(l => !l.full).reduce((s, l) => s + l.cartons, 0), 0),
    defaultRule: [...used].filter(id => palletRule(products.get(id) ?? {}).isDefault).map(id => products.get(id)?.code ?? '').filter(Boolean).sort(),
  };
}

/** Le pedane scelte valgono per questi articoli? Sì solo se i cartoni per articolo sono gli stessi. */
export function palletsFit(pallets: OrderPallet[], items: PalletItem[]): boolean { return sameCartons(cartonsByProduct(pallets), itemCartons(items)); }

/**
 * Piano di un'uscita: le pedane scelte se valgono ancora per questi articoli (source 'scelte'), altrimenti la proposta
 * automatica; stale = l'ordine ha pedane scelte che non valgono più (uscita parziale, pronto ridotto, righe cambiate).
 */
export function shipmentPalletPlan(state: Source, order: Order, items: PalletItem[]): { plan: PalletPlan; source: 'scelte' | 'automatiche'; stale: boolean } {
  if (order.pallets && palletsFit(order.pallets, items)) return { plan: configuredPlan(state, order.pallets, items), source: 'scelte', stale: false };
  return { plan: palletPlan(items), source: 'automatiche', stale: Boolean(order.pallets) };
}

/**
 * Piano di un gruppo di ordini dello stesso cliente (stessa scheda di carico): gli ordini con pedane scelte valide hanno
 * le loro; gli altri vanno insieme in una palletPlan automatica. Numerazione 1..N: prima le scelte, nell'ordine degli
 * ordini, poi le automatiche.
 */
export function groupPalletPlan(state: Source, orders: Order[], itemsOf: (o: Order) => PalletItem[]): { plan: PalletPlan; stale: string[] } {
  const chosen: Pallet[] = []; const auto: PalletItem[] = []; const stale: string[] = []; const defaults = new Set<string>();
  for (const o of orders) {
    const items = itemsOf(o);
    const r = shipmentPalletPlan(state, o, items);
    if (r.stale) stale.push(o.id);
    if (r.source === 'scelte') { chosen.push(...r.plan.pallets); r.plan.defaultRule.forEach(c => defaults.add(c)); } else auto.push(...items);
  }
  const rest = palletPlan(auto); rest.defaultRule.forEach(c => defaults.add(c));
  const pallets = [...chosen, ...rest.pallets].map((p, i) => ({ ...p, index: i + 1 }));
  return {
    plan: { pallets, count: pallets.length, full: pallets.filter(p => p.kind === 'intera').length, cartons: pallets.reduce((t, p) => t + p.cartons, 0), loose: pallets.reduce((t, p) => t + p.layers.filter(l => !l.full).reduce((s, l) => s + l.cartons, 0), 0), defaultRule: [...defaults].sort() },
    stale,
  };
}

/**
 * Stato delle pedane di un ordine per la scheda: testo, scelte o automatiche, da rifare. Stessa regola dell'uscita
 * (shipmentPalletPlan): con il pronto i cartoni del pronto, prima del pronto quelli ancora da spedire (da produrre compreso).
 */
export function orderPalletsInfo(state: Source, order: Order): { pallets: OrderPallet[]; source: 'scelte' | 'automatiche'; stale: boolean } {
  const ready = order.status === 'prepared' && Boolean(order.prepared);
  const r = shipmentPalletPlan(state, order, itemsOfOrder(state, order, ready ? 'pronto' : 'aperte'));
  return { pallets: r.source === 'scelte' ? order.pallets! : toOrderPallets(r.plan), source: r.source, stale: r.stale };
}

/* ----- Bozza della finestra: un solo salvataggio alla fine (order.create oppure order.pallets) ----- */

export type PalletDraft = OrderPallet[];
const clone = (d: PalletDraft): PalletDraft => d.map(p => ({ items: p.items.map(x => ({ ...x })) }));
const codeKey = (v: string) => v.replace(/\s+/g, '').toUpperCase();

/** Bozza di partenza della scheda dell'ordine: le pedane scelte se valgono, altrimenti la proposta. */
export function palletDraftFromOrder(state: Source, order: Order): PalletDraft { return clone(orderPalletsInfo(state, order).pallets); }
export function addPallet(draft: PalletDraft): PalletDraft { return [...clone(draft), { items: [] }]; }
export function removePallet(draft: PalletDraft, index: number): PalletDraft { return clone(draft).filter((_, i) => i !== index); }
export function setCartons(draft: PalletDraft, index: number, productId: string, cartons: number): PalletDraft {
  return clone(draft).map((p, i) => i !== index ? p : { items: p.items.map(x => x.productId === productId ? { ...x, cartons } : x) });
}
export function removeItem(draft: PalletDraft, index: number, productId: string): PalletDraft {
  return clone(draft).map((p, i) => i !== index ? p : { items: p.items.filter(x => x.productId !== productId) });
}
/** Cartoni ancora da mettere per articolo (solo quelli > 0), in ordine di codice. */
export function remaining(need: OrderPalletNeed, draft: PalletDraft): { productId: string; code: string; cartons: number }[] {
  const placed = cartonsByProduct(draft.map(p => ({ items: p.items.filter(x => Number.isFinite(x.cartons) && x.cartons > 0) })));
  return [...need].map(([productId, n]) => ({ productId, code: n.code, cartons: n.cartons - (placed.get(productId) ?? 0) })).filter(x => x.cartons > 0);
}
/** Articolo dell'ordine dal codice scritto (spazi tolti, maiuscole e minuscole uguali) o dall'id. */
export function findNeedProduct(need: OrderPalletNeed, codeOrId: string): string | undefined {
  if (need.has(codeOrId)) return codeOrId;
  const key = codeKey(codeOrId);
  return key ? [...need].find(([, n]) => codeKey(n.code) === key)?.[0] : undefined;
}
/**
 * Aggiunge un articolo dell'ordine alla pedana: propone i cartoni ancora da mettere di quell'articolo, al massimo quanti
 * ne stanno nella pedana. Già sulla pedana: resta com'è. Codice non dell'ordine: error con il testo della finestra.
 */
export function addItem(state: Source, need: OrderPalletNeed, draft: PalletDraft, index: number, codeOrId: string): { draft: PalletDraft; productId?: string; error?: string } {
  const productId = findNeedProduct(need, codeOrId);
  if (!productId) return { draft, error: `Nessun articolo dell'ordine con il codice «${codeOrId.trim()}».` };
  const pallet = draft[index];
  if (!pallet || pallet.items.some(x => x.productId === productId)) return { draft, productId };
  const products = new Map(state.products.map(p => [p.id, p]));
  const rules = [...pallet.items.map(x => palletRule(products.get(x.productId) ?? {})), palletRule(products.get(productId) ?? {})];
  const room = rules[0].perLayer * Math.min(...rules.map(r => r.layers)) - pallet.items.reduce((t, x) => t + (Number.isFinite(x.cartons) ? Math.max(0, x.cartons) : 0), 0);
  const left = remaining(need, draft).find(x => x.productId === productId)?.cartons ?? 0;
  const cartons = Math.max(0, Math.min(left, room));
  return { draft: clone(draft).map((p, i) => i !== index ? p : { items: [...p.items, { productId, cartons }] }), productId };
}
/** «Metti su una pedana nuova»: i cartoni che restano di un articolo su pedane nuove, piene finché si può. */
export function placeRemaining(state: Source, need: OrderPalletNeed, draft: PalletDraft, productId: string): PalletDraft {
  const left = remaining(need, draft).find(x => x.productId === productId)?.cartons ?? 0;
  const perPallet = palletRule(state.products.find(p => p.id === productId) ?? {}).perPallet;
  const added: OrderPallet[] = [];
  for (let n = left; n > 0; n -= perPallet) added.push({ items: [{ productId, cartons: Math.min(n, perPallet) }] });
  return [...clone(draft), ...added];
}
/** Rifai la proposta: la stessa proposta automatica del server. */
export function autoFill(state: Source, need: OrderPalletNeed): PalletDraft { return proposeOrderPallets(state, need); }
/** Tutti gli errori della bozza, con gli stessi testi del server (non si ferma al primo). */
export function collectPalletErrors(state: Pick<State, 'products'>, need: OrderPalletNeed, draft: PalletDraft): OrderPalletProblem[] {
  return orderPalletProblems(state, need, draft, true).problems;
}

/**
 * Bisogno del nuovo ordine dalle righe scritte (articolo e quantità), con gli stessi lotti FEFO e lo stesso da produrre
 * che calcolerà il server: così la finestra controlla le pedane come order.create.
 */
export function newOrderNeed(state: State, rows: { productId: string; quantity: number }[], today: string, date?: string): OrderPalletNeed {
  const lines: Order['lines'] = []; const toProduce: NonNullable<Order['toProduce']> = [];
  for (const r of rows) {
    if (!r.productId || !(r.quantity > 0) || !Number.isSafeInteger(r.quantity)) continue;
    const plan = allocateFefo(state, r.productId, r.quantity, today, undefined, date || undefined);
    lines.push(...plan.lines.map(l => ({ lotId: l.lotId, quantity: l.quantity, shipped: 0 })));
    if (plan.missing) toProduce.push({ productId: r.productId, quantity: plan.missing });
  }
  return orderPalletNeed(state, { lines, toProduce });
}
/** Testa della sezione: «3 pedane: 2 intere + 1 mista da 36», «1 pedana: 1 da 20», «nessuna pedana». */
export function palletHeadText(state: Pick<State, 'products'>, pallets: OrderPallet[]): string {
  if (!pallets.length) return 'nessuna pedana';
  const m = /^(\d+)(?: \((.*)\))?$/.exec(orderPalletsText(state, pallets));
  const n = pallets.length;
  return `${n} ${n === 1 ? 'pedana' : 'pedane'}${m?.[2] ? `: ${m[2]}` : ''}`;
}
