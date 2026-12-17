import { env } from 'cloudflare:workers';
import { json, serverError } from '../../../../lib/server/http.ts';
import { identify } from '../../../../lib/server/auth.ts';
import { readLive } from '../../../../lib/server/pallet-live.ts';
export const dynamic = 'force-dynamic';
/**
 * Magazzino dal vivo (pedane P11): GET ?dopo=<at>|<id> → { serverTime, version, letture, dopo }. Sola lettura, per
 * amministrazione e laboratorio; non apre lo stato (lib/server/pallet-live.ts). Interruttore spento = letture vuote.
 */
export async function GET(request: Request) {
 const who = await identify(request, env, import.meta.env.DEV);
 if (!who) return json({ error: 'Accedi per consultare lo stabilimento.' }, 401);
 try {
  if (!env.DB) throw new Error('Archivio non disponibile.');
  return json(await readLive(env.DB, new URL(request.url).searchParams.get('dopo')));
 }
 catch (error) { return serverError(error, 'Impossibile leggere Magazzino dal vivo.'); }
}
