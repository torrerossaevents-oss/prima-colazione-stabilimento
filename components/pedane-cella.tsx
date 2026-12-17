"use client";
/**
 * Pagina Cella dell'iPad (contratto scritto da P1, 15/12/2026; P4 la riempie con la pistola, la scheda e la coda dei
 * salvataggi). Una sola pagina, senza menu (#cella). A interruttore spento dice «Pedane spente» e niente altro.
 * Ogni scritta viene da lib/pedane-parole.ts.
 */
import { palletsOn } from '../lib/pallets';
import { PEDANE } from '../lib/pedane-parole';
import type { State } from '../lib/domain';

export default function PedaneCella({ state, loaded }: { state: State; loaded: boolean }) {
  const on = palletsOn(state);
  return <main id="contenuto" className="page-content pedane-cella" tabIndex={-1} aria-labelledby="pedane-cella-title">
    <div className="page-heading"><div><h1 id="pedane-cella-title">{PEDANE.cellTitle}</h1><p>{loaded ? (on ? PEDANE.nextText(PEDANE.firstPallet) : PEDANE.off) : ''}</p></div></div>
    {loaded && <section className="panel" role="status"><div className="panel-body">
      <p style={{ fontSize: 40, margin: 0 }}>{on ? PEDANE.tapToStart : PEDANE.off}</p>
      <p className="form-help">{on ? PEDANE.cellWaiting : PEDANE.cellOffHelp}</p>
    </div></section>}
  </main>;
}
