import { env } from 'cloudflare:workers';
import type { Action } from '../../../lib/domain.ts';
import { commit, domainStatus, MAX_REQUEST_BYTES, readWorkspace, REQUEST_ID } from '../../../lib/server/workspace.ts';
import { activeDeviceCount } from '../../../lib/server/devices.ts';
import { json, readLimited, sameOrigin, serverError } from '../../../lib/server/http.ts';
import { identify } from '../../../lib/server/auth.ts';
import { canRecordAction } from '../../../lib/permissions.ts';
import { forRole, pricesOnIn } from '../../../lib/price-privacy.ts';
import { APP_VERSION, pageOutdated, PAGE_OUTDATED_TEXT } from '../../../lib/app-version.ts';
export const dynamic = 'force-dynamic';
function database() { if (!env.DB) throw new Error('Archivio non disponibile.'); return env.DB; }
export async function GET(request: Request) {
 const who = await identify(request, env, import.meta.env.DEV);
 if (!who) return json({ error: 'Accedi per consultare lo stabilimento.' }, 401);
 try {
  // «?leggero=1»: rilettura periodica della pagina, senza i conteggi dell'archivio (collaudo giro 1).
  const db = database(); const light = new URL(request.url).searchParams.get('leggero') === '1';
  // Con il listino acceso il laboratorio non riceve prezzi (lib/price-privacy.ts), in nessuna risposta; spento come main.
  // Gli errori senza stato non hanno prezzi: true non cambia niente.
  const body = { ...(await readWorkspace(db, { counts: !light })), devicesEnabled: (await activeDeviceCount(db)) > 0, role: who.role, appVersion: APP_VERSION };
  return json(forRole(who.role, body, pricesOnIn(body.state))); }
 catch (error) { const known = domainStatus(error); return known ? json(forRole(who.role, { ...known, appVersion: APP_VERSION }, true), known.status) : serverError(error, 'Impossibile leggere l’archivio.'); }
}
export async function POST(request: Request) {
 const who = await identify(request, env, import.meta.env.DEV);
 if (!who) return json({ error: 'Accedi prima di salvare.' }, 401);
 if (!sameOrigin(request)) return json({ error: 'Origine della richiesta non autorizzata.' }, 403);
 try {
  const raw = await readLimited(request, MAX_REQUEST_BYTES); if (raw === null) return json({ error: 'Richiesta troppo grande.' }, 413);
  let input: { action: Action; expectedVersion: number; requestId: string; appVersion?: unknown }; try { input = JSON.parse(raw); } catch { return json({ error: 'Richiesta non valida.' }, 400); }
  if (!input || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0 || typeof input.requestId !== 'string' || !REQUEST_ID.test(input.requestId) || !input.action) return json({ error: 'Richiesta incompleta o versione non valida.' }, 400);
  // Pagina di un'altra versione del programma (aperta prima di una pubblicazione): niente salvataggio, va ricaricata.
  // Anche una pagina ferma, che non ha riletto i dati dopo la pubblicazione, lo scopre al primo invio. Senza versione
  // (pagine di prima del controllo, prove dell'API) si salva come prima.
  if (pageOutdated(APP_VERSION, typeof input.appVersion === 'string' && input.appVersion ? input.appVersion : APP_VERSION)) return json({ error: PAGE_OUTDATED_TEXT, code: 'page-outdated', appVersion: APP_VERSION }, 409);
  // The profile decides which operations can be recorded, also by their fields (lib/permissions.ts, canRecordAction).
  if (!canRecordAction(who.role, input.action)) return json({ error: 'Operazione riservata all’amministrazione: con l’accesso del laboratorio non si può registrare.', code: 'forbidden' }, 403);
  const db = database();
  const result = await commit(db, { action: input.action, expectedVersion: input.expectedVersion, requestId: input.requestId, actor: who.id, role: who.role, devicesEnabled: (await activeDeviceCount(db)) > 0, sheetRequired: true });
  // Ogni risposta dice la versione del programma: una pagina vecchia lo vede e chiede di ricaricare (lib/app-version.ts).
  // Anche la risposta del salvataggio (stato nuovo, doppione, conflitto) passa senza prezzi al laboratorio.
  // Risposta senza stato (errore): niente prezzi dentro, true non cambia niente.
  if (!result.ok) { const { status, ...body } = result; return json(forRole(who.role, { ...body, ok: undefined, appVersion: APP_VERSION }, body.state ? pricesOnIn(body.state) : true), status); }
  return json(forRole(who.role, { ...result, ok: undefined, appVersion: APP_VERSION }, pricesOnIn(result.state)));
 } catch (error) { const known = domainStatus(error); return known ? json(forRole(who.role, { ...known, appVersion: APP_VERSION }, true), known.status) : serverError(error); }
}
