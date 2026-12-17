import { env } from 'cloudflare:workers';
import { readProductHistory, readRecall } from '../../../../lib/server/recall.ts';
import { json, serverError, requireDb } from '../../../../lib/server/http.ts';
import { identify } from '../../../../lib/server/auth.ts';
import { forRole, pricesOnIn } from '../../../../lib/price-privacy.ts';
import { normalizeLotQuery, recallLot, RECALL_PRODUCT_ID } from '../../../../lib/lot-recall.ts';
import { todayRome } from '../../../../lib/domain.ts';
import { productHistory, tracePeriod } from '../../../../lib/trace-search.ts';
import { APP_VERSION } from '../../../../lib/app-version.ts';
export const dynamic = 'force-dynamic';
/**
 * GET ?lot=261204&productId= — richiamo di un lotto (carichi 5/9): sola lettura, una transazione su stato, archivio e
 * storico. Per tutti i profili che entrano (amministrazione e laboratorio). In modalità prova non si chiama mai.
 * GET ?productId=…&from=AAAA-MM-GG&to=AAAA-MM-GG&customer=… senza lotto — ricerca per articolo con periodo (flusso
 * completo, pezzo F9): di base 3 mesi fino a oggi, al massimo un anno; risposta con kind 'product' (lib/trace-search.ts).
 */
export async function GET(request: Request) {
 const who = await identify(request, env, import.meta.env.DEV);
 if (!who) return json({ error: 'Accedi per consultare il richiamo.' }, 401);
 const url = new URL(request.url);
 const lot = normalizeLotQuery(url.searchParams.get('lot') ?? '');
 const productId = url.searchParams.get('productId') || undefined;
 if (productId !== undefined && !RECALL_PRODUCT_ID.test(productId)) return json({ error: 'Articolo non valido.' }, 400);
 if (!lot && productId) return productSearch(url, productId, who.role);
 if (lot.length < 1 || lot.length > 80) return json({ error: 'Scrivi il lotto da cercare, per esempio 261204.' }, 400);
 try {
  const read = await readRecall(requireDb(env.DB), { lot, productId });
  const now = new Date().toISOString();
  return json(forRole(who.role, { ...recallLot({ state: read.state, lot, productId, archivedOrders: read.archivedOrders, archivedLots: read.archivedLots, archivedSessions: read.archivedSessions, moves: read.moves, ...(read.lotProducts ? { lotProducts: read.lotProducts } : {}), archiveIncluded: true, truncated: read.truncated, today: todayRome(now), now }), ...(read.pallets ? { pallets: read.pallets } : {}), appVersion: APP_VERSION }, pricesOnIn(read.state)));
 } catch (error) { return serverError(error, 'Impossibile leggere il richiamo.'); }
}

/** Ricerca per articolo con periodo (pezzo F9): stessa transazione unica, letture limitate al periodo; al laboratorio senza prezzi (forRole). */
async function productSearch(url: URL, productId: string, role: string) {
 const now = new Date().toISOString(); const today = todayRome(now);
 const period = tracePeriod({ from: url.searchParams.get('from'), to: url.searchParams.get('to') }, today);
 if ('error' in period) return json({ error: period.error }, 400);
 const customer = url.searchParams.get('customer')?.trim() || undefined;
 if (customer && customer.length > 80) return json({ error: 'Scrivi al massimo 80 caratteri per il cliente.' }, 400);
 try {
  const read = await readProductHistory(requireDb(env.DB), { productId, ...period });
  return json(forRole(role, { ...productHistory({ ...read, productId, ...period, ...(customer ? { customer } : {}), archiveIncluded: true, today, now }), appVersion: APP_VERSION }, pricesOnIn(read.state)));
 } catch (error) { return serverError(error, 'Impossibile leggere la ricerca per articolo.'); }
}
