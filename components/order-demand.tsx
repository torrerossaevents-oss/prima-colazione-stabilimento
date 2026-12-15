"use client";
/**
 * «Ordini e disponibilità» nella pagina Produzione (passo 1, richiesta di Teo del 02/12/2026): per ogni
 * articolo quanto è prenotato dagli ordini aperti, per giorno di consegna, accanto a presenti e disponibili,
 * con gli ordini dietro ogni numero. Solo lettura: i dati vengono da lib/order-demand.ts. Riporti (F18): sotto «Da
 * produrre» la merce in attesa del prossimo ordine del cliente, solo come informazione (non è da produrre).
 */
import { Fragment, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ChevronDown, ChevronRight, ClipboardList, Printer } from 'lucide-react';
import { cartons, type OrderDemandRow } from '../lib/order-demand';

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const itDate = (d: string) => d ? d.split('-').reverse().join('/') : '—';
const dayMonth = (d: string) => d ? d.split('-').reverse().slice(0, 2).join('/') : '—';

/** Quantità con l'unità; «≈ N cartoni» se l'articolo ha più unità per cartone (e non è già in cartoni). */
function Qty({ v, row, mode }: { v: number; row: OrderDemandRow; mode: 'up' | 'down' }) {
  const box = row.unita.toUpperCase() === 'CRT' ? null : cartons(v, row.unitsPerBox, mode);
  return <>{n(v)} {row.unita}{box != null && v > 0 && <small className="demand-box">≈ {n(box)} {box === 1 ? 'cartone' : 'cartoni'}</small>}</>;
}

function Warnings({ row, onOpenOrder }: { row: OrderDemandRow; onOpenOrder: (orderId: string) => void }) {
  const items: ReactNode[] = [];
  if (row.fasce.ritardo > 0) items.push(<li key="late">{n(row.fasce.ritardo)} {row.unita} oltre la data consigliata</li>);
  for (const w of row.avvisi.prenotatiSuScaduti) items.push(<li key={'exp' + w.orderId + w.lotId}>{n(w.quantita)} {row.unita} prenotati sul lotto {w.lotto}, scaduto il {dayMonth(w.scadenza)}: non può partire. L’amministrazione può annullare l’ordine (o il residuo) e reinserirlo: la parte che manca diventa «da produrre». <button type="button" className="button secondary small" onClick={() => onOpenOrder(w.orderId)}>Apri negli ordini</button></li>);
  for (const w of row.avvisi.scadePrimaDellaConsegna) items.push(<li key={'soon' + w.orderId + w.lotId}>{n(w.quantita)} {row.unita} prenotati sul lotto {w.lotto} che scade il {dayMonth(w.scadenza)}, prima della data consigliata del {dayMonth(w.dataOrdine)} <button type="button" className="button secondary small" onClick={() => onOpenOrder(w.orderId)}>Apri negli ordini</button></li>);
  if (row.bloccati > 0) items.push(<li key="blocked">Bloccati {n(row.bloccati)} {row.unita}</li>);
  if (row.sottoScorta) items.push(<li key="min">Sotto scorta: disponibili {n(row.disponibili)}, minimo {n(row.minStock)} {row.unita}</li>);
  if (row.lavorazioneAperta) items.push(<li key="run">Lavorazione aperta adesso</li>);
  return items.length ? <ul className="demand-warnings">{items}</ul> : <span>—</span>;
}

export default function OrderDemand({ rows, today, loaded = true, onOpenOrder }: { rows: OrderDemandRow[]; today: string; loaded?: boolean; onOpenOrder: (orderId: string) => void }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [printedAt, setPrintedAt] = useState('');
  const toggle = (id: string) => setOpen(s => { const next = new Set(s); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const withOrders = rows.filter(r => r.ordini.length > 0);
  function print() {
    // L'ora di stampa deve essere già nella pagina quando si apre la finestra di stampa.
    flushSync(() => setPrintedAt(new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' }).format(new Date())));
    document.body.classList.add('printing-demand');
    const done = () => { document.body.classList.remove('printing-demand'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  }
  return <section className="panel order-demand" id="ordini-e-disponibilita" aria-labelledby="demand-title">
    <div className="panel-head"><div><h2 id="demand-title">Ordini e disponibilità</h2><p className="demand-printed">Stampato il {printedAt} · giorno di riferimento {itDate(today)}</p></div>{loaded && rows.length > 0 && <button type="button" className="button secondary small demand-print" onClick={print}><Printer size={16} aria-hidden="true"/>Stampa</button>}</div>
    <div className="panel-body">
      <p className="demand-intro">Ogni ordine qui sotto ha già la sua merce prenotata in magazzino, salvo i lotti con un avviso di scadenza. «Disponibili» è la merce che resta libera per nuovi ordini: non va tolta dai prenotati. «Da produrre» è la parte degli ordini che manca: non è prenotata e la prende da sola la merce valida che entra, prima agli ordini con la data consigliata più vicina. «In attesa del prossimo ordine» è la merce che un cliente riceverà con il suo prossimo ordine: non è ancora da produrre e lo diventa quando l’ordine arriva.</p>
      {!loaded ? <p className="demand-empty"><ClipboardList size={18} aria-hidden="true"/>Ordini non ancora letti dall’archivio: i numeri compaiono appena i dati sono caricati.</p>
        : !withOrders.length && <p className="demand-empty"><ClipboardList size={18} aria-hidden="true"/>Nessun ordine aperto.</p>}
      {loaded && rows.length > 0 && <div className="table-wrap"><table className="data-table demand-table">
        <caption className="sr-only">Merce prenotata dagli ordini aperti per articolo e giorno di consegna, con presenti e disponibili</caption>
        <thead><tr><th>Articolo</th><th className="num">Oggi e oltre la data</th><th className="num">Domani</th><th className="num">Fra 2 e 7 giorni</th><th className="num">Oltre 7 giorni</th><th className="num">Senza data</th><th className="num">Totale prenotato</th><th className="num">Da produrre</th><th className="num">Presenti</th><th className="num">Disponibili</th><th>Avvisi</th></tr></thead>
        <tbody>{rows.map(r => { const isOpen = open.has(r.productId); const hasOrders = r.ordini.length > 0; return <Fragment key={r.productId}>
          <tr className={'demand-row' + (isOpen ? ' open' : '')}>
            <td>{hasOrders ? <button type="button" className="stock-toggle" aria-expanded={isOpen} onClick={() => toggle(r.productId)}>{isOpen ? <ChevronDown size={18} aria-hidden="true"/> : <ChevronRight size={18} aria-hidden="true"/>}<span>{r.codice} · {r.nome}</span></button> : <span className="demand-name">{r.codice} · {r.nome}</span>}</td>
            <td className="num nowrap" data-label="Oggi e oltre la data"><Qty v={r.fasce.ritardo + r.fasce.oggi} row={r} mode="up"/></td>
            <td className="num nowrap" data-label="Domani"><Qty v={r.fasce.domani} row={r} mode="up"/></td>
            <td className="num nowrap" data-label="Fra 2 e 7 giorni"><Qty v={r.fasce.fra2e7} row={r} mode="up"/></td>
            <td className="num nowrap" data-label="Oltre 7 giorni"><Qty v={r.fasce.oltre} row={r} mode="up"/></td>
            <td className="num nowrap" data-label="Senza data"><Qty v={r.fasce.senzaData} row={r} mode="up"/></td>
            <td className="num nowrap" data-label="Totale prenotato"><Qty v={r.totale} row={r} mode="up"/></td>
            <td className="num nowrap" data-label="Da produrre"><Qty v={r.daProdurre} row={r} mode="up"/>{r.inAttesaRiporto > 0 && <small className="demand-box demand-carry" style={{ whiteSpace: 'normal' }}>in attesa del prossimo ordine: {n(r.inAttesaRiporto)} {r.unita}{r.riportatoVolte > 1 && ` · riportato ${n(r.riportatoVolte)} volte`}</small>}</td>
            <td className="num nowrap" data-label="Presenti"><Qty v={r.presenti} row={r} mode="down"/></td>
            <td className="num nowrap" data-label="Disponibili"><Qty v={r.disponibili} row={r} mode="down"/></td>
            <td data-label="Avvisi"><Warnings row={r} onOpenOrder={onOpenOrder}/></td>
          </tr>
          {hasOrders && <tr className={'demand-orders' + (isOpen ? '' : ' print-only-row')}><td colSpan={11}><ol className="demand-order-list" aria-label={`Ordini aperti di ${r.codice}`}>{r.ordini.map(o => <li key={o.orderId}>
            <span className="demand-order-head"><span>{o.cliente}</span><span>{o.destinazione}</span><span>{o.consegna}</span><span className="chip gray plain">{o.stato}</span><span>Uscita {o.uscita}</span>{o.residuo > 0 && <span>Da consegnare {n(o.residuo)} {r.unita}</span>}{o.daProdurre > 0 && <span>Da produrre {n(o.daProdurre)} {r.unita}</span>}</span>
            <span className="demand-order-lots">{o.lotti.map(l => <span key={l.lotId}>lotto {l.codice} · {l.area} · scad. {l.scadenza ? itDate(l.scadenza) : 'non prevista'} · {n(l.residuo)} {r.unita}</span>)}</span>
            <button type="button" className="button secondary small demand-open" onClick={() => onOpenOrder(o.orderId)}>Apri negli ordini</button>
          </li>)}</ol></td></tr>}
        </Fragment>; })}</tbody>
      </table></div>}
    </div>
  </section>;
}
