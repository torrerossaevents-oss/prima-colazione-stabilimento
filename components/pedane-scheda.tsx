"use client";
/**
 * Scheda della pedana (P5, 15/12/2026; architetto.md v3.1, «Scheda della Cella»), in Magazzino e in Cella.
 * A vista: il numero grande dei cartoni, intera / resto / mista, posto, righe lotto e cartoni, FERMO rosso se c'è un lotto
 * bloccato (caso 21), avviso giallo per le miste (casi 2-3), «da confermare» (caso 33). Con `onOk` e `onFix` mostra OK
 * (verde) e «Non è così» (arancione); Tutta, ±N (cartoni per strato dell'articolo) e ±1 compaiono solo dopo «Non è così».
 * Se il server deve sapere il lotto (pedana mista con cartoni in meno, o cartoni in più: casi 15 e 30), dopo OK la scheda
 * chiede «Di che lotto sono…» con un tasto per lotto e «Non so» (fixChoice; tests/pallets-move.test.ts, R4).
 * Ogni scritta viene da lib/pedane-parole.ts o da SPOSTA in lib/pallets-move.ts.
 */
import { useState } from 'react';
import type { State } from '../lib/domain';
import { fixChoice, palletView, SPOSTA } from '../lib/pallets-move';
import { PEDANE } from '../lib/pedane-parole';

const big = { minHeight: 88, minWidth: 160, fontSize: 28 } as const;
const small = { minHeight: 56, minWidth: 72, fontSize: 22 } as const;

/** `onFix(n, lot, unknown)`: n = cartoni contati; lot = lotto scelto; unknown = «Non so» (FixAction di lib/pallets-move.ts). */
export default function PedaneScheda({ state, code, onOk, onFix }: { state: State; code?: string; onOk?: () => void; onFix?: (n: number, lot?: string, unknown?: true) => void }) {
  const [adjust, setAdjust] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const view = code ? palletView(state, code) : undefined;
  if (!view) return null;
  const n = adjust ?? view.total;
  const keys = !!onOk && !!onFix;
  const choice = keys && asking && adjust !== null ? fixChoice(state, view.code, adjust) : undefined;
  const done = () => { setAdjust(null); setAsking(false); };
  const ok = () => {
    if (adjust === null || adjust === view.total) { onOk!(); done(); return; }
    if (fixChoice(state, view.code, adjust)) { setAsking(true); return; }
    onFix!(adjust); done();
  };
  const sub = [view.kind, view.status, view.place ? PEDANE.placeOf(view.place) : undefined].filter(Boolean).join(' · ');
  return <section className="panel pedane-scheda" data-testid="pedane-scheda" data-fermo={view.fermo ? 'si' : undefined} aria-labelledby={`scheda-${view.code}`}>
    <div className="panel-head"><h2 id={`scheda-${view.code}`}>{view.title}</h2><span>{view.code}</span></div>
    <div className="panel-body">
      {view.fermo && <p role="alert" data-testid="scheda-fermo" style={{ margin: '0 0 12px', padding: '12px 16px', borderRadius: 8, background: '#a3001b', color: '#fff', fontSize: 22 }}>{view.fermo}</p>}
      {view.warn && <p className="notice amber" role="status" data-testid="scheda-avviso">{view.warn}</p>}
      <p data-testid="scheda-numero" style={{ fontSize: 64, lineHeight: 1, margin: '0 0 4px' }}>{n}</p>
      <p className="form-help" style={{ color: '#000' }}>{PEDANE.cartons(n)} · {sub}</p>
      {view.toConfirm && <p className="notice amber" data-testid="scheda-da-confermare">{view.why ?? SPOSTA.toConfirm}</p>}
      {view.rows.length > 0 && <div className="table-wrap"><table className="data-table">
        <thead><tr><th scope="col">{SPOSTA.lotHead}</th><th scope="col">{SPOSTA.productHead}</th><th scope="col">{SPOSTA.cartonsHead}</th></tr></thead>
        <tbody>{view.rows.map(r => <tr key={r.lot} data-bloccato={r.blocked ? 'si' : undefined}>
          <td>{r.lot}{r.blocked ? ` · ${SPOSTA.blockedMark}` : ''}</td><td>{r.product}</td><td>{r.n}</td>
        </tr>)}</tbody>
      </table></div>}
      {keys && <div className="page-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 16 }}>
        {!choice && <button type="button" className="button primary" style={big} onClick={ok}>{PEDANE.ok}</button>}
        {adjust === null && <button type="button" className="button secondary" style={{ ...big, borderColor: '#c25e00' }} onClick={() => setAdjust(view.total)}>{PEDANE.notSo}</button>}
      </div>}
      {choice && <div data-testid="scheda-lotto" role="group" aria-labelledby={`scheda-lotto-${view.code}`} style={{ marginTop: 16 }}>
        <p id={`scheda-lotto-${view.code}`} style={{ fontSize: 24, margin: '0 0 8px' }}>{choice.ask}</p>
        <div className="page-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          {choice.lots.map(l => <button key={l.id} type="button" className="button secondary" style={big} onClick={() => { onFix!(adjust!, l.id); done(); }}>{`${SPOSTA.lotHead} ${l.label}`}</button>)}
          <button type="button" className="button secondary" style={{ ...big, borderColor: '#c25e00' }} onClick={() => { onFix!(adjust!, undefined, true); done(); }}>{SPOSTA.dontKnow}</button>
        </div>
      </div>}
      {keys && adjust !== null && !choice && <div className="page-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        <button type="button" className="button secondary" style={small} onClick={() => setAdjust(view.total)}>{PEDANE.all}</button>
        <button type="button" className="button secondary" style={small} onClick={() => setAdjust(Math.max(0, n - view.layer))}>{`−${view.layer}`}</button>
        <button type="button" className="button secondary" style={small} onClick={() => setAdjust(n + view.layer)}>{`+${view.layer}`}</button>
        <button type="button" className="button secondary" style={small} onClick={() => setAdjust(Math.max(0, n - 1))}>{`−${1}`}</button>
        <button type="button" className="button secondary" style={small} onClick={() => setAdjust(n + 1)}>{`+${1}`}</button>
      </div>}
    </div>
  </section>;
}
