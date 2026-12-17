"use client";
/**
 * Riquadro «Pedane» in Magazzino (P1, 15/12/2026; architetto.md v3.1, «Dove stanno le cose»). Si vede solo a interruttore
 * acceso: spento, Magazzino resta com'è oggi. Conta le pedane per stato e dice quanti Fogli pedana sono da stampare e
 * quante pedane sono da sistemare (le liste e i tasti li aggiungono P3 e P7). Ogni scritta viene da lib/pedane-parole.ts.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { palletsOn } from '../lib/pallets';
import { PEDANE } from '../lib/pedane-parole';
import { sheetQueue } from '../lib/pallets-sheets';
import { palletIssues, splitIssues } from '../lib/pallets-issues';
// Pedane P7: elenchi Pedane da sistemare, Pedane miste da sciogliere e riepilogo di fine turno, sotto il riquadro.
import PedaneSistemare from './pedane-sistemare';
import { bornOn } from '../lib/pallets-birth';
import type { State } from '../lib/domain';

/**
 * Correzione 1, D12: in Magazzino una sola riga di riepilogo con i conteggi e «Apri pedane»; sotto, chiusi, Pedane da
 * sistemare, miste, riepilogo di fine turno e la coda dei Fogli pedana (riserva di P3b, `children`). Con un FERMO o con il
 * blocchetto PEDANA NUOVA quasi finito il riquadro si apre da solo: negli altri giorni il catalogo di sempre resta in alto.
 */
export default function PedaneMagazzino({ state, today, children, onAction, disabled }: { state: State; today: string; children?: ReactNode; onAction?: Parameters<typeof PedaneSistemare>[0]['onAction']; disabled?: boolean }) {
  const on = palletsOn(state);
  const issues = on ? palletIssues(state, today) : [];
  const urgent = issues.some(i => i.kind === 'fermo' || i.kind === 'blocchetto');
  // Aperto da chi lo apre (o da un FERMO): un salvataggio che toglie l'urgenza non lo richiude sotto le mani.
  const [opened, setOpened] = useState(urgent);
  useEffect(() => { if (urgent) setOpened(true); }, [urgent]);
  if (!on) return null;
  const pallets = state.pallets ?? [];
  const by = (s: string) => pallets.filter(p => p.s === s).length;
  const toPrint = sheetQueue(state).codes.length;
  const { toFix: fixList, mixed } = splitIssues(issues);
  const toFix = fixList.length;
  const facts: [string, number][] = [[PEDANE.inCell, by('c')], [PEDANE.noPlace, by('n')], [PEDANE.outgoing, by('k')]];
  return <details className="panel pedane-dettagli" style={{ margin: '0 0 16px' }} open={opened} onToggle={e => setOpened(e.currentTarget.open)} data-testid="pedane-magazzino">
    <summary className="panel-head pedane-magazzino" style={{ cursor: 'pointer', listStyle: 'none', display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', minHeight: 48 }}>
      <h2 id="pedane-magazzino-title" style={{ margin: 0 }}>{PEDANE.palletsTitle}</h2>
      <span className="form-help" style={{ color: '#000', margin: 0 }}>{facts.map(([label, n]) => `${label} ${n}`).join(' · ')} · {PEDANE.sheetsToPrint(toPrint)} · {PEDANE.toFix}: {toFix} · {PEDANE.mixedToSplit}: {mixed.length}</span>
      <span className="button secondary small" style={{ marginLeft: 'auto' }}>{PEDANE.openPallets}</span>
    </summary>
    {/* Cella leggera (17/12/2026): la voce della Cella porta alla pagina /cella dell'iPad, con il suo pacchetto leggero. */}
    <div className="panel-body"><p className="form-help" style={{ color: '#000' }}><a className="button secondary small" href="/cella" data-testid="apri-cella">{PEDANE.openCell}</a> {PEDANE.openCellHelp}</p><PedaneSistemare state={state} today={today} onAction={onAction} disabled={disabled}/>{children}</div>
  </details>;
}

/**
 * Riga «pedane nate» in Produzione (P2, 15/12/2026; architetto.md v3.1, «Il percorso», passo 1). Solo a interruttore
 * acceso: spento, Produzione resta com'è oggi. Quante pedane sono nate oggi a fine produzione e «Dopo: attacca i fogli alle
 * pedane»: i fogli li stampa chi sta alla produzione dalla pagina della linea (P3b, Teo 15/12 ore 14:55); la coda in
 * Magazzino resta come riserva. Prove: tests/pallets-birth.test.ts, tests/pallets-linea.test.ts.
 */
export function PedaneNate({ state, today }: { state: State; today: string }) {
  if (!palletsOn(state)) return null;
  return <div className="notice pedane-nate" role="status">
    <div>
      <p>{PEDANE.bornToday(bornOn(state, today))}</p>
      <p className="pedane-nate-next">{PEDANE.nextText(PEDANE.attachSheets)}</p>
    </div>
  </div>;
}
