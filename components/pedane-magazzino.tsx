"use client";
/**
 * Riquadro «Pedane» in Magazzino (P1, 15/12/2026; architetto.md v3.1, «Dove stanno le cose»). Si vede solo a interruttore
 * acceso: spento, Magazzino resta com'è oggi. Conta le pedane per stato e dice quanti Fogli pedana sono da stampare e
 * quante pedane sono da sistemare (le liste e i tasti li aggiungono P3 e P7). Ogni scritta viene da lib/pedane-parole.ts.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Check, Printer, RefreshCw } from 'lucide-react';
import { palletsOn } from '../lib/pallets';
import { LINEA, PEDANE } from '../lib/pedane-parole';
import { lineaAnswer, lineaFlowKeep, lineaFlowKept, lineaNext, lineaPrint, lineaSheets, lineaView, type LineaFlow } from '../lib/pallets-linea';
import PedaneFoglioPrint, { type FoglioJob } from './pedane-foglio';
import { sheetQueue } from '../lib/pallets-sheets';
import { palletIssues, splitIssues } from '../lib/pallets-issues';
// Pedane P7: elenchi Pedane da sistemare, Pedane miste da sciogliere e riepilogo di fine turno, sotto il riquadro.
import PedaneSistemare from './pedane-sistemare';
import { bornOn } from '../lib/pallets-birth';
import type { Action, State } from '../lib/domain';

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
 * acceso: spento, Produzione resta com'è oggi. Quante pedane sono nate oggi a fine produzione e, per chi segue la
 * produzione dal gestionale (ruolo laboratorio, `pallet.printed`), il tasto «Stampa i fogli pedana (N)» → stampa del
 * browser (A4 in due metà A5 con codice a barre) → «I fogli sono usciti bene?» Sì / No → «Dopo: attacca i fogli alle
 * pedane», con «Stampa di nuovo» (COPIA). Non sta sull'iPad della Linea: lì gli operatori usano solo Avvia, CHIUDI e
 * «Ultima etichetta» (Teo, 17/12). La coda in Magazzino resta come riserva. Logica in lib/pallets-linea.ts.
 * Prove: tests/pallets-birth.test.ts, tests/pallets-linea.test.ts, tests/ui/produzione-fogli.mjs.
 */
export function PedaneNate({ state, today, canPrint = false, disabled = false, trial = false, onAction }: { state: State; today: string; canPrint?: boolean; disabled?: boolean; trial?: boolean; onAction?: (action: Action, message: string) => Promise<boolean> }) {
  // Revisione #89: il passo (domanda, COPIA) resta cambiando pagina; si parte da quello salvato in lib/pallets-linea.ts.
  const [flow, setFlowState] = useState(() => lineaFlowKept(trial));
  const setFlow = useCallback((next: (f: LineaFlow) => LineaFlow) => setFlowState(f => { const v = next(f); lineaFlowKeep(trial, v); return v; }), [trial]);
  const [job, setJob] = useState<FoglioJob | null>(null);
  const done = useCallback(() => setJob(null), []);
  if (!palletsOn(state)) return null;
  const sheets = lineaSheets(state, today);
  const view = canPrint && onAction ? lineaView(sheets, flow) : { kind: 'nulla' as const };
  const off = disabled || Boolean(job);
  function print(codes: string[]) {
    setFlow(f => lineaPrint(f, state, codes));
    setJob({ kind: 'sheets', codes, at: new Date().toISOString(), trial });
  }
  async function yes() {
    const saved = await onAction!({ type: 'pallet.printed', codes: flow.codes, keys: flow.keys } as unknown as Action, LINEA.saved(flow.codes.length));
    setFlow(f => lineaAnswer(f, true, saved));
  }
  return <div className="notice pedane-nate">
    <div>
      <p role="status">{PEDANE.bornToday(bornOn(state, today))}</p>
      {view.kind === 'stampa' && <>
        {view.no && <p className="pedane-nate-warn" role="status">{LINEA.stillToPrint}</p>}
        <div className="page-actions"><button className="button primary" type="button" disabled={off} onClick={() => print(sheets!.codes)}><Printer size={17}/>{LINEA.printSheets(view.n)}</button></div>
        <p className="form-help">{LINEA.help}</p>
      </>}
      {view.kind === 'domanda' && <div className="pedane-nate-ask" role="status">
        <b>{LINEA.sheetsOk}</b>
        <div className="page-actions"><button className="button primary" type="button" disabled={off} onClick={() => void yes()}><Check size={17}/>{LINEA.yes}</button><button className="button secondary" type="button" disabled={off} onClick={() => setFlow(f => lineaAnswer(f, false))}>{LINEA.no}</button></div>
      </div>}
      {lineaNext(view) && <p className="pedane-nate-next" role="status">{LINEA.next}</p>}
      {view.kind === 'fatto' && <div className="page-actions"><button className="button secondary small" type="button" disabled={off} onClick={() => print(flow.last)}><RefreshCw size={15}/>{LINEA.reprint}</button></div>}
    </div>
    <PedaneFoglioPrint state={state} job={job} onDone={done}/>
  </div>;
}
