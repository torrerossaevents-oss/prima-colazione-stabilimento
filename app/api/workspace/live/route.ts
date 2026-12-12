import { env } from 'cloudflare:workers';
import { liveStatus } from '../../../../lib/server/devices.ts';
import { readVersionRow } from '../../../../lib/server/version.ts';
import { json, serverError } from '../../../../lib/server/http.ts';
import { identify } from '../../../../lib/server/auth.ts';
import { APP_VERSION } from '../../../../lib/app-version.ts';
export const dynamic = 'force-dynamic';
/**
 * Conteggio dal vivo del ponte: una sola riga di stato, leggibile da amministrazione e laboratorio. Con la versione
 * dell'archivio (G2-2, una riga senza payload: la pagina Linea rilegge tutto solo quando cambia) e la versione del
 * programma (una pagina vecchia se ne accorge alla prima lettura). Se la versione non si legge vale null e la risposta
 * resta quella del ponte.
 */
export async function GET(request: Request) {
 const who = await identify(request, env, import.meta.env.DEV);
 if (!who) return json({ error: 'Accedi per consultare lo stabilimento.' }, 401);
 try {
  if (!env.DB) throw new Error('Archivio non disponibile.');
  const serverTime = new Date().toISOString();
  const [live, version] = await Promise.all([liveStatus(env.DB), readVersionRow(env.DB).then(row => row?.version ?? null, () => null)]);
  return json({ serverTime, live, version, appVersion: APP_VERSION });
 }
 catch (error) { return serverError(error, 'Impossibile leggere il conteggio dal vivo.'); }
}
