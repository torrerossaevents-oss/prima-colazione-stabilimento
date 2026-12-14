'use client';
import { useEffect, useRef, useState } from 'react';
import { jsonWithin, request, TimeoutError } from '../lib/client-api';
import { LIVE_POLL_MS, type Live } from '../lib/live';

export type LiveCount = {
  live: Live | null;
  serverTime: string | null;
  /** Ora locale (Date.now()) di arrivo dell'ultima lettura riuscita: la pagina dell'ufficio la confronta con il suo orologio. */
  receivedAt: number | null;
  /** Versione dell'archivio nell'ultima lettura riuscita (G2-2); null se /live non la dà o non è un numero. */
  version: number | null;
  /** Versione del programma sul server nell'ultima lettura riuscita (lib/app-version.ts); null se /live non la dà. */
  appVersion: string | null;
  /** performance.now() alla partenza dell'ultima lettura riuscita (G2-2): si confronta con altre ore della stessa pagina. */
  sentAt: number | null;
  /** Letture fallite di fila; torna a 0 dopo una riuscita. */
  failures: number;
  /**
   * Errore dell'ultima lettura fallita, solo con un testo che la pagina mostra già: il testo del server (campo error di
   * una risposta non OK), il tempo scaduto (TimeoutError) o la connessione non riuscita (TypeError). Altrimenti null.
   */
  lastError: Error | null;
};

type LiveBody = { live?: Live | null; serverTime?: unknown; version?: unknown; appVersion?: unknown; error?: unknown };
/** Tempo massimo di una lettura, dalla partenza alla fine del corpo. */
const LIVE_TIMEOUT_MS = 8_000;
const EMPTY: LiveCount = { live: null, serverTime: null, receivedAt: null, version: null, appVersion: null, sentAt: null, failures: 0, lastError: null };

/**
 * Legge /api/workspace/live mentre `enabled` è vero e la pagina è visibile, ogni `intervalMs`. In modalità prova va
 * passato false. Una lettura alla volta (G2-2): la successiva si programma solo alla fine della precedente, con un solo
 * setTimeout; l'intervallo sta in un ref, e se si accorcia l'attesa in corso si riprogramma. Pagina nascosta: nessuna
 * richiesta; al ritorno una lettura subito, se non ce n'è già una in volo. Dopo un errore si aspetta l'intervallo normale.
 * Le letture fallite (eccezione, risposta non OK, non JSON o senza serverTime, nessuna risposta o corpo non finito entro
 * 8 s) lasciano i dati dell'ultima riuscita.
 */
export function useLiveCount(enabled: boolean, intervalMs: number = LIVE_POLL_MS): LiveCount {
  const [data, setData] = useState<LiveCount>(EMPTY);
  const interval = useRef(intervalMs);
  const shorten = useRef<(() => void) | null>(null);
  useEffect(() => {
    const shorter = intervalMs < interval.current;
    interval.current = intervalMs;
    if (shorter) shorten.current?.();
  }, [intervalMs]);
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Attesa in corso: quando è cominciata e quando è prevista la lettura (performance.now()).
    let waitFrom = performance.now(); let dueAt = waitFrom;
    let flying: AbortController | null = null;
    const visible = () => document.visibilityState === 'visible';
    const wait = () => { clearTimeout(timer); waitFrom = performance.now(); dueAt = waitFrom + interval.current; timer = setTimeout(tick, interval.current); };
    // Pagina nascosta: il giro continua senza richieste, così la catena non si ferma anche senza l'evento del ritorno.
    function tick() { if (visible()) void read(); else wait(); }
    async function read() {
      if (stopped || flying) return;
      clearTimeout(timer);
      const own = new AbortController(); flying = own;
      const sentAt = performance.now();
      let next: LiveCount | null = null; let error: Error | null = null;
      try {
        const res = await request('/api/workspace/live', { signal: own.signal }, LIVE_TIMEOUT_MS);
        // Anche il corpo entro gli 8 s: un corpo fermo a metà non deve fermare la catena (TimeoutError, testo di request()).
        const parsed = await jsonWithin(res, sentAt + LIVE_TIMEOUT_MS - performance.now(), LIVE_TIMEOUT_MS);
        const body = parsed && typeof parsed === 'object' ? parsed as LiveBody : null;
        if (res.ok && body && typeof body.serverTime === 'string') {
          next = { live: body.live ?? null, serverTime: body.serverTime, receivedAt: Date.now(), version: typeof body.version === 'number' && Number.isSafeInteger(body.version) ? body.version : null,
            appVersion: typeof body.appVersion === 'string' ? body.appVersion : null, sentAt, failures: 0, lastError: null };
        } else if (!res.ok && body && typeof body.error === 'string' && body.error) error = new Error(body.error);
      } catch (e) {
        error = e instanceof TimeoutError || e instanceof TypeError ? e : null;
      } finally {
        // Fine della lettura: la richiesta si chiude, anche con un corpo rimasto a metà (request() tiene collegato il
        // segnale anche dopo la risposta); a lettura finita l'abort non cambia niente.
        own.abort();
        if (flying === own) flying = null;
        if (!stopped) {
          const ok = next;
          setData(prev => ok ?? { ...prev, failures: prev.failures + 1, lastError: error });
          wait();
        }
      }
    }
    // Intervallo più corto: la lettura in attesa si anticipa (mai prima di quanto già previsto); con una lettura in volo
    // ci pensa la sua fine.
    shorten.current = () => {
      if (stopped || flying) return;
      const due = waitFrom + interval.current;
      if (due >= dueAt) return;
      dueAt = due; clearTimeout(timer);
      timer = setTimeout(tick, Math.max(0, due - performance.now()));
    };
    const back = () => { if (visible()) void read(); };
    const shown = (e: PageTransitionEvent) => { if (e.persisted) back(); };
    timer = setTimeout(() => { void read(); }, 0);
    document.addEventListener('visibilitychange', back);
    window.addEventListener('pageshow', shown);
    return () => {
      stopped = true; clearTimeout(timer); flying?.abort(); shorten.current = null;
      document.removeEventListener('visibilitychange', back); window.removeEventListener('pageshow', shown);
    };
  }, [enabled]);
  return data;
}
