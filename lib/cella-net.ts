/**
 * Letture e salvataggi della Cella (ricontrollo del reparto alla #89, 18/12/2026, gruppo s2). Tutto della sola Cella:
 * lib/client-api.ts lo usa anche la Linea e non cambia.
 * - Un tetto di tempo su tutta la richiesta, intestazioni E corpo (request() di client-api ha il tetto solo fino alle
 *   intestazioni; il corpo si legge con jsonWithin). Alla scadenza il corpo rimasto a metà si chiude.
 * - Accesso scaduto: un rinvio verso la pagina di accesso (redirect «manual»: la risposta è `opaqueredirect`), una pagina
 *   HTML al posto dei dati (con 2xx o 403) o un 401 danno 401, cioè «Accedi di nuovo», mai «Rete assente».
 * - Rete persa, tempo scaduto o risposta illeggibile: 0 (la coda ripete uguale, stesso requestId). Errori del server
 *   (5xx) e 404, 408, 429 senza dati (anche con una pagina HTML): il loro numero, e la coda ripete da sola.
 * - 400, 413, 422 senza la risposta JSON del gestionale: 0 come la rete persa, più `odd` con il numero avuto. La coda
 *   riprova uguale e dopo 20 di fila dice «Il gestionale non accetta questa lettura: chiama l'ufficio» (quarto
 *   ricontrollo 89d, U3).
 * Prove: tests/rev89b-s2-rete.test.ts, tests/rev89b-s2-fresh.test.ts (riga 10), tests/rev89d-u2-coda.test.ts (U3).
 */
import { jsonWithin, request } from './client-api.ts';

/** odd: il numero vero (400, 413, 422) quando la risposta non era quella del gestionale e `status` vale 0 (U3). */
export type NetResult<T> = { status: number; data?: T; odd?: number };

export async function cellaJson<T = Record<string, unknown>>(url: string, init: RequestInit = {}, totalMs = 15_000): Promise<NetResult<T>> {
  const stop = new AbortController();
  const start = Date.now();
  try {
    const res = await request(url, { ...init, redirect: 'manual', signal: stop.signal }, totalMs);
    if (res.type === 'opaqueredirect' || res.status === 401 || (res.status >= 300 && res.status < 400)) return { status: 401 };
    const type = res.headers.get('content-type') ?? '';
    // Una pagina al posto dei dati con 2xx o 403 è la pagina di accesso: «Accedi di nuovo». Con altri numeri (404, 408, 429,
    // 5xx) resta il numero: la coda ripete da sola (correzione dopo il collaudo s2, difetto 2).
    // 400, 413, 422 senza la risposta JSON del gestionale (pagina HTML di un proxy, corpo illeggibile, JSON senza
    // `error`): 0, la coda riprova uguale con lo stesso requestId come in b666c8c. Solo il rifiuto vero del gestionale
    // toglie l'elemento e dice «Lettura non valida» (terzo ricontrollo 89c; tests/rev89c-t2-rete.test.ts, G5-G7).
    const refusal = res.status === 400 || res.status === 413 || res.status === 422;
    if (!type.includes('application/json')) return refusal ? { status: 0, odd: res.status } : { status: (res.status >= 200 && res.status < 300) || res.status === 403 ? 401 : res.status };
    const data = await jsonWithin(res, totalMs - (Date.now() - start), totalMs);
    if (!data || typeof data !== 'object') return res.status >= 500 ? { status: res.status } : refusal ? { status: 0, odd: res.status } : { status: 0 };
    if (refusal && !(typeof (data as { error?: unknown }).error === 'string' && (data as { error: string }).error.length > 0)) return { status: 0, odd: res.status };
    return { status: res.status, data: data as T };
  } catch {
    return { status: 0 };
  } finally {
    stop.abort(); // chiude il corpo rimasto a metà (dopo una lettura completa non cambia niente)
  }
}
