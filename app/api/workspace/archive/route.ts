import { env } from 'cloudflare:workers';
import { archivePage, WORKSPACE_ID } from '../../../../lib/server/workspace.ts';
import { json, serverError, requireDb } from '../../../../lib/server/http.ts';
import { identify } from '../../../../lib/server/auth.ts';
import { forRole } from '../../../../lib/price-privacy.ts';
export const dynamic = 'force-dynamic';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** GET ?kind=order|session|lot&from=&to=&q=&before=<day>|<id>&limit= — archived rows, newest first. */
export async function GET(request: Request) {
 const who = await identify(request, env, import.meta.env.DEV);
 if (!who) return json({ error: 'Accedi per consultare l’archivio.' }, 401);
 const url = new URL(request.url); const kind = url.searchParams.get('kind');
 if (kind !== 'order' && kind !== 'session' && kind !== 'lot') return json({ error: 'Tipo di archivio non valido.' }, 400);
 const from = url.searchParams.get('from') || undefined; const to = url.searchParams.get('to') || undefined;
 if ((from && !DAY.test(from)) || (to && !DAY.test(to))) return json({ error: 'Intervallo di date non valido.' }, 400);
 const before = url.searchParams.get('before'); const [day, id] = before ? before.split('|') : [];
 try {
  // Listino acceso? Solo la chiave dell'interruttore, senza leggere tutto lo stato (spento = risposta come main).
  const flag = await requireDb(env.DB).prepare("SELECT json_extract(payload, '$.carichi.tsPriceEnabled') AS enabled FROM workspaces WHERE id = ?").bind(WORKSPACE_ID).first<{ enabled: unknown }>();
  const pricesOn = flag?.enabled === 1 || flag?.enabled === true;
  return json(forRole(who.role, await archivePage(requireDb(env.DB), { kind, from, to, q: url.searchParams.get('q') ?? undefined, before: day && id ? { day, id } : undefined, limit: Number(url.searchParams.get('limit')) || 50 }), pricesOn)); }
 catch (error) { return serverError(error, 'Impossibile leggere l’archivio.'); }
}
