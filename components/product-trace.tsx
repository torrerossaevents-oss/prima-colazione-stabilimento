'use client';
/**
 * Ricerca per articolo nello storico (flusso completo, F10): «solo il codice», con periodo e cliente. Quando l'abbiamo
 * venduto, a chi, quanto, con quale documento, su quale camion e pedana; produzione e resi del periodo. Sola lettura.
 * Il calcolo è in lib/trace-search.ts (server e, in prova, browser); qui solo la vista e il CSV.
 */
import { Download } from 'lucide-react';
import { dayText, fullTraceText, palletsText, stampText } from '../lib/lot-recall';
import { traceCsv, traceCsvName, traceLimitsText, tracePeriodText, traceRowsText, traceSaleNotes, traceTitle, traceTotalsText, type TraceResult, type TraceSale } from '../lib/trace-search';

const nf = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const orderCode = (id: string) => id.slice(0, 8).toUpperCase();

/** Segni della riga: non partita in rosso, il resto in ambra; il testo dice sempre cosa vuol dire (mai solo il colore). */
function SaleFlags({ x }: { x: TraceSale }) {
  const notes = traceSaleNotes(x);
  if (!notes.length) return null;
  return <span className="recall-flags">{notes.map(t => <span key={t} className={'chip ' + (t.startsWith('non partita') || t.startsWith('consegna non riuscita') ? 'red' : 'amber')}>{t}</span>)}</span>;
}

export function ProductTraceResult({ result, onCsv }: { result: TraceResult; onCsv: (name: string, content: string) => void }) {
  const r = result; const u = r.unit;
  const rowsNote = traceRowsText(r);
  return <div className="recall-result trace-result" aria-live="polite">
    <div className="recall-summary">
      <h3>{traceTitle(r)}</h3>
      <p>{tracePeriodText(r)}</p>
      <p className="trace-totals">{traceTotalsText(r)}</p>
      <p>Ricerca del {stampText(r.generatedAt)} · comprende gli ordini archiviati: {r.archiveIncluded ? 'SÌ' : 'NO'}</p>
      <p>{fullTraceText(r.fullTraceSince)}</p>
      <p className={r.truncated ? 'recall-truncated' : ''}>{traceLimitsText(r)}</p>
    </div>

    <section className="recall-item" aria-label="A chi e quanto">
      <h4 className="recall-table-title">A chi e quanto</h4>
      {r.byCustomer.length ? <div className="table-wrap"><table className="data-table recall-table">
        <thead><tr><th>Cliente (codice)</th><th className="num">Quantità</th><th className="num">CRT</th><th className="num">Uscite</th><th>Ultima uscita</th></tr></thead>
        <tbody>{r.byCustomer.map(c => <tr key={c.customer + (c.customerCode ?? '')}><td>{c.customer}{c.customerCode ? ` (${c.customerCode})` : ''}</td><td className="num">{nf(c.quantity)} {u}</td><td className="num">{nf(c.cartons)}</td><td className="num">{nf(c.documents)}</td><td>{dayText(c.lastDate)}</td></tr>)}</tbody>
      </table></div> : <p className="recall-empty">Nessuna consegna nel periodo{r.customer ? ' per questo cliente' : ''}.</p>}

      <h4 className="recall-table-title">Vendite</h4>
      {rowsNote && <p className="recall-empty">{rowsNote}</p>}
      {r.sales.length ? <div className="table-wrap"><table className="data-table recall-table">
        <thead><tr><th>Data del documento</th><th>Documento</th><th>Cliente</th><th>Lotto</th><th className="num">Quantità</th><th>Mezzo e pedana</th></tr></thead>
        <tbody>{[...r.sales].reverse().map(x => <tr key={`${x.orderId}-${x.n}-${x.lotId}`}>
          <td>{dayText(x.date)}</td>
          <td>{x.document}<small className="recall-sub">ordine {orderCode(x.orderId)} · uscita {x.n}</small><SaleFlags x={x}/></td>
          <td>{x.customer}{x.customerCode ? ` (${x.customerCode})` : ''}<small className="recall-sub">{x.destination || '—'}</small></td>
          <td>{x.lot}<small className="recall-sub">{[x.produced ? `prodotto il ${dayText(x.produced)}` : '', x.expiry ? `TMC ${dayText(x.expiry)}` : ''].filter(Boolean).join(' · ') || '—'}</small></td>
          <td className="num">{nf(x.quantity)} {u}{(u !== 'CRT' || x.cartons !== x.quantity) && <small className="recall-sub">{nf(x.cartons)} CRT</small>}</td>
          <td>{[x.vehicle, x.plate].filter(Boolean).join(' · ') || '—'}{palletsText(x) && <small className="recall-sub">{palletsText(x)}</small>}</td>
        </tr>)}</tbody>
      </table></div> : <p className="recall-empty">Nessuna uscita nel periodo{r.customer ? ' per questo cliente' : ''}.</p>}

      <div className="recall-grid">
        <div>
          <h4 className="recall-table-title">Produzione ed entrate</h4>
          {r.production.length ? <div className="table-wrap"><table className="data-table recall-table">
            <thead><tr><th>Giorno</th><th>Lotto</th><th className="num">Cartoni</th><th>Dettaglio</th></tr></thead>
            <tbody>{r.production.map((p, i) => <tr key={i}><td>{dayText(p.day)}</td><td>{p.lot}</td><td className="num">{nf(p.cartons)}</td><td>{p.kind === 'lavorazione' ? ['Lavorazione', p.status === 'active' ? 'in corso' : '', p.ident ? `IDENT. ${p.ident}` : '', p.scrapCartons ? `scarti ${nf(p.scrapCartons)}` : ''].filter(Boolean).join(' · ') : `Entrata${p.detail ? ' · ' + p.detail : ''}`}</td></tr>)}</tbody>
          </table></div> : <p className="recall-empty">Nessuna lavorazione o entrata nel periodo.</p>}
        </div>
        <div>
          <h4 className="recall-table-title">Resi</h4>
          {r.returns.length ? <div className="table-wrap"><table className="data-table recall-table">
            <thead><tr><th>Giorno</th><th>Lotto</th><th className="num">Quantità</th><th>Documento e cliente</th></tr></thead>
            <tbody>{r.returns.map((x, i) => <tr key={i}><td>{dayText(x.day)}</td><td>{x.lot}</td><td className="num">{nf(x.quantity)} {u}</td><td>{x.document ?? x.reference ?? '—'}{x.customer && <small className="recall-sub">{x.customer}</small>}{x.note && <small className="recall-sub">{x.note}</small>}</td></tr>)}</tbody>
          </table></div> : <p className="recall-empty">Nessun reso nel periodo.</p>}
        </div>
      </div>
    </section>

    <div className="recall-actions">
      <button type="button" className="button secondary" onClick={() => onCsv(traceCsvName(r), traceCsv(r))}><Download size={17} aria-hidden="true"/>Scarica CSV</button>
    </div>
  </div>;
}
