import { env } from 'cloudflare:workers';
import { readRecall } from '../../../../lib/server/recall.ts';
import { json, serverError, requireDb } from '../../../../lib/server/http.ts';
import { identify } from '../../../../lib/server/auth.ts';
import { forRole } from '../../../../lib/price-privacy.ts';
import { normalizeLotQuery, recallLot, RECALL_PRODUCT_ID } from '../../../../lib/lot-recall.ts';
import { todayRome } from '../../../../lib/domain.ts';
import { APP_VERSION } from '../../../../lib/app-version.ts';
export const dynamic = 'force-dynamic';
/**
 * GET ?lot=261204&productId= — richiamo di un lotto (carichi 5/9): sola lettura, una transazione su stato, archivio e
 * storico. Per tutti i profili che entrano (amministrazione e laboratorio). In modalità prova non si chiama mai.
 */
export async function GET(request: Request) {
 const who = await identify(request, env, import.meta.env.DEV);
 if (!who) return json({ error: 'Accedi per consultare il richiamo.' }, 401);
 const url = new URL(request.url);
 const lot = normalizeLotQuery(url.searchParams.get('lot') ?? '');
 if (lot.length < 1 || lot.length > 80) return json({ error: 'Scrivi il lotto da cercare, per esempio 261204.' }, 400);
 const productId = url.searchParams.get('productId') || undefined;
 if (productId !== undefined && !RECALL_PRODUCT_ID.test(productId)) return json({ error: 'Articolo non valido.' }, 400);
 try {
  const read = await readRecall(requireDb(env.DB), { lot, productId });
  const now = new Date().toISOString();
  return json(forRole(who.role, { ...recallLot({ state: read.state, lot, productId, archivedOrders: read.archivedOrders, archivedLots: read.archivedLots, archivedSessions: read.archivedSessions, moves: read.moves, archiveIncluded: true, truncated: read.truncated, today: todayRome(now), now }), appVersion: APP_VERSION }));
 } catch (error) { return serverError(error, 'Impossibile leggere il richiamo.'); }
}
