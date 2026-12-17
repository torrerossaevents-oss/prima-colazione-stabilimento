"use client";
/**
 * Pedane da sistemare, Pedane miste da sciogliere e riepilogo di fine turno, in Magazzino (P7, 15/12/2026; architetto.md
 * v3.1, «Il percorso», riga «sempre»). Solo lettura e solo a interruttore acceso: spento, Magazzino resta com'è oggi.
 * Ogni avviso dice il rimedio («Dopo:»); fatto il rimedio, sparisce da solo. Nessun avviso blocca un'azione.
 * Le scritte vengono da lib/pallets-issues.ts (SISTEMA) e lib/pedane-parole.ts. Prove: tests/pallets-issues.test.ts e
 * tests/ui/pedane-sistemare.mjs (a video e in stampa).
 */
import { useEffect } from 'react';
import { palletsOn } from '../lib/pallets';
import { SISTEMA, palletIssues, shiftSummary, splitIssues, type Issue, type IssueKind } from '../lib/pallets-issues';
import type { State } from '../lib/domain';

const PRINT_CLASS = 'pedane-stampa-riepilogo';
// In stampa esce solo il riepilogo di fine turno (A4 verticale), il resto della pagina resta nascosto. A video l'elenco degli
// avvisi aperti non si ripete (sta già sopra): esce solo sul foglio, sotto i numeri.
// Gli 8 numeri del riepilogo stanno in 2 righe piene da 4 (2 colonne sotto 760 px), senza la riga mezza vuota della
// griglia automatica di .station-facts.
const PRINT_CSS = `.pedane-riepilogo .station-facts{grid-template-columns:repeat(4,minmax(0,1fr))}@media screen and (max-width:760px){.pedane-riepilogo .station-facts{grid-template-columns:repeat(2,minmax(0,1fr))}}.pedane-riepilogo .solo-stampa{display:none}@media print{body.${PRINT_CLASS} .pedane-riepilogo .solo-stampa{display:block}body.${PRINT_CLASS} *{visibility:hidden!important}body.${PRINT_CLASS} .pedane-riepilogo,body.${PRINT_CLASS} .pedane-riepilogo *{visibility:visible!important}body.${PRINT_CLASS} .pedane-riepilogo{position:absolute;left:0;top:0;width:100%;border:0;box-shadow:none}body.${PRINT_CLASS} .pedane-riepilogo .no-print{display:none!important}}`;
const tone: Record<IssueKind, string> = { fermo: 'red', mista: 'amber', conferma: 'blue', conto: 'amber', cercare: 'amber', foglio: 'gray', blocchetto: 'gray', errore: 'red' };

function IssueList({ items, testId }: { items: Issue[]; testId: string }) {
  return <ul className="pedane-avvisi" data-testid={testId} style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>
    {items.map((i, k) => <li key={`${i.kind}-${i.code}-${k}`} data-kind={i.kind} data-code={i.code} style={{ display: 'grid', gap: 4, paddingBottom: 10, borderBottom: '1px solid var(--line, #e5e5e5)' }}>
      <span><span className={'chip ' + (tone[i.kind as IssueKind] ?? 'gray')}>{SISTEMA.kind[i.kind as IssueKind] ?? i.kind}</span> <b>{i.text}</b></span>
      {i.remedy && <span className="form-help">{SISTEMA.remedy} {i.remedy}</span>}
    </li>)}
  </ul>;
}

export default function PedaneSistemare({ state, today }: { state: State; today: string }) {
  useEffect(() => {
    const off = () => document.body.classList.remove(PRINT_CLASS);
    window.addEventListener('afterprint', off);
    return () => { window.removeEventListener('afterprint', off); off(); };
  }, []);
  if (!palletsOn(state)) return null;
  const issues = palletIssues(state, today);
  const { toFix, mixed } = splitIssues(issues);
  const summary = shiftSummary(state, today);
  const print = () => { document.body.classList.add(PRINT_CLASS); window.print(); };
  return <>
    <style>{PRINT_CSS}</style>
    <section className="panel pedane-sistemare" style={{ margin: '0 0 16px' }} aria-labelledby="pedane-sistemare-title">
      <div className="panel-head"><h2 id="pedane-sistemare-title">{SISTEMA.title}</h2><span className={'chip ' + (toFix.length ? 'amber' : 'green')}>{toFix.length}</span></div>
      <div className="panel-body">{toFix.length ? <IssueList items={toFix} testId="pedane-da-sistemare"/> : <p className="form-help">{SISTEMA.none}</p>}</div>
    </section>
    <section className="panel pedane-miste" style={{ margin: '0 0 16px' }} aria-labelledby="pedane-miste-title">
      <div className="panel-head"><h2 id="pedane-miste-title">{SISTEMA.mixedTitle}</h2><span className={'chip ' + (mixed.length ? 'amber' : 'green')}>{mixed.length}</span></div>
      <div className="panel-body">{mixed.length ? <>
        <div className="notice amber" role="status"><div><p>{SISTEMA.mixedWarn}</p></div></div>
        <IssueList items={mixed} testId="pedane-miste-elenco"/>
      </> : <p className="form-help">{SISTEMA.noneMixed}</p>}</div>
    </section>
    <section className="panel pedane-riepilogo" style={{ margin: '0 0 16px' }} aria-labelledby="pedane-riepilogo-title">
      <div className="panel-head"><h2 id="pedane-riepilogo-title">{SISTEMA.summary}</h2><span className="chip gray">{SISTEMA.summaryDay(summary.day)}</span></div>
      <div className="panel-body">
        <dl className="station-facts" data-testid="pedane-riepilogo-numeri">{summary.rows.map(([label, n]) => <div key={label}><dt>{label}</dt><dd>{n}</dd></div>)}</dl>
        {summary.open.length ? <div className="solo-stampa"><h3 style={{ fontSize: '1rem', margin: '14px 0 8px' }}>{SISTEMA.summaryOpen}</h3><IssueList items={summary.open} testId="pedane-riepilogo-aperti"/></div> : <p className="form-help">{SISTEMA.summaryAllOk}</p>}
        <div className="page-actions no-print"><button className="button secondary small" type="button" onClick={print}>{SISTEMA.printSummary}</button></div>
      </div>
    </section>
  </>;
}
