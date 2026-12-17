"use client";
/**
 * Cella leggera (17/12/2026): la pagina /cella dell'iPad della cella. Carica solo la Cella (components/pedane-cella.tsx),
 * non il resto del gestionale, e legge lo stato UNA volta all'apertura (GET /api/workspace?leggero=1, stesso accesso e
 * stessi permessi del gestionale: li decide il server). La Cella parte da quella lettura e non la ripete.
 * Interruttore spento: «Pedane spente» e nessun'altra lettura (PedaneCella). Prova a video: tests/ui/pedane-cella.mjs.
 */
import { useCallback, useEffect, useState } from 'react';
import PedaneCella from './pedane-cella';
import { request } from '../lib/client-api';
import { CELLA, PEDANE } from '../lib/pedane-parole';
import type { State } from '../lib/domain';

type Loaded = { state: State; version: number };

export default function CellaApp() {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try {
      const res = await request('/api/workspace?leggero=1');
      const body = await res.json().catch(() => null) as { state?: State; version?: number; error?: string } | null;
      if (res.ok && body?.state && Number.isSafeInteger(body.version)) { setData({ state: body.state, version: body.version! }); return; }
      setError(body?.error || CELLA.openError);
    } catch { setError(CELLA.openError); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (data) return <PedaneCella state={data.state} loaded version={data.version}/>;
  return <main id="contenuto" className="page-content pedane-cella" aria-labelledby="pedane-cella-title">
    <div className="page-heading"><div><h1 id="pedane-cella-title">{PEDANE.cellTitle}</h1></div></div>
    {error ? <section className="panel" role="alert"><div className="panel-body"><p className="cella-title">{error}</p>
      <button type="button" className="cella-start" onClick={() => void load()}>{CELLA.openRetry}</button></div></section>
      : <p className="cella-queue" role="status">{CELLA.opening}</p>}
  </main>;
}
