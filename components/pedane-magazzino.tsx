"use client";
/**
 * Riquadro «Pedane» in Magazzino (P1, 15/12/2026; architetto.md v3.1, «Dove stanno le cose»). Si vede solo a interruttore
 * acceso: spento, Magazzino resta com'è oggi. Conta le pedane per stato e dice quanti Fogli pedana sono da stampare e
 * quante pedane sono da sistemare (le liste e i tasti li aggiungono P3 e P7). Ogni scritta viene da lib/pedane-parole.ts.
 */
import { palletsOn } from '../lib/pallets';
import { PEDANE } from '../lib/pedane-parole';
import { sheetQueue } from '../lib/pallets-sheets';
import { palletIssues } from '../lib/pallets-issues';
import { bornOn } from '../lib/pallets-birth';
import type { State } from '../lib/domain';

export default function PedaneMagazzino({ state, today }: { state: State; today: string }) {
  if (!palletsOn(state)) return null;
  const pallets = state.pallets ?? [];
  const by = (s: string) => pallets.filter(p => p.s === s).length;
  const toPrint = sheetQueue(state).codes.length;
  const toFix = palletIssues(state, today).length;
  const facts: [string, number][] = [[PEDANE.inCell, by('c')], [PEDANE.noPlace, by('n')], [PEDANE.outgoing, by('k')]];
  return <section className="panel pedane-magazzino" style={{ margin: '0 0 16px' }} aria-labelledby="pedane-magazzino-title">
    <div className="panel-head"><h2 id="pedane-magazzino-title">{PEDANE.palletsTitle}</h2></div>
    <div className="panel-body">
      <dl className="station-facts">{facts.map(([label, n]) => <div key={label}><dt>{label}</dt><dd>{PEDANE.count(n)}</dd></div>)}</dl>
      <p className="form-help">{PEDANE.sheetsToPrint(toPrint)} · {PEDANE.toFix}: {toFix}</p>
    </div>
  </section>;
}

/**
 * Riga «pedane nate» in Produzione (P2, 15/12/2026; architetto.md v3.1, «Il percorso», passo 1). Solo a interruttore
 * acceso: spento, Produzione resta com'è oggi. Quante pedane sono nate oggi a fine produzione e il tasto «Dopo:» che porta
 * qui in Magazzino, ai Fogli pedana da stampare (il conto viene da sheetQueue, P3). Prova: tests/pallets-birth.test.ts.
 */
export function PedaneNate({ state, today, onOpen }: { state: State; today: string; onOpen: () => void }) {
  if (!palletsOn(state)) return null;
  return <div className="notice pedane-nate" role="status">
    <div>
      <p>{PEDANE.bornToday(bornOn(state, today))}</p>
      <div className="page-actions"><span>{PEDANE.next}</span><button className="button secondary small" type="button" onClick={onOpen}>{PEDANE.sheetsToPrint(sheetQueue(state).codes.length)}</button></div>
    </div>
  </div>;
}
