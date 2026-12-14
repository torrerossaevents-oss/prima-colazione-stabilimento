"use client";
/**
 * Giacenza per prodotto: un totale unico per articolo; un clic apre i suoi lotti in ordine di scadenza
 * (FEFO), con evidenziato quello che esce per primo negli ordini. I numeri dell'articolo vengono da tutti i
 * suoi lotti nell'area scelta (`areaLots`) e cambiano solo con l'area; filtro di stato e ricerca (`lots`)
 * scelgono soltanto quali articoli e lotti elencare (regola in lib/stock-rows.ts).
 * F8c: sotto l'articolo, sempre visibili, le righe «in cella, già venduta, parte il…» delle uscite rimandate in cella
 * (lib/late-stock.ts): merce già scaricata che non conta nei presenti.
 */
import { Fragment, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { Lot, Product } from '../lib/domain';
import { productStockRows, type LotInfo } from '../lib/stock-rows';
import { lateText, type LateRow } from '../lib/late-stock';

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const itDate = (d: string) => d ? d.split('-').reverse().join('/') : '—';

export default function StockByProduct({ lots, areaLots, filtered = false, product, lotInfo, today, soonDays = 7, late = [] }: { lots: Lot[]; areaLots: Lot[]; filtered?: boolean; late?: LateRow[]; product: (id: string) => Product | undefined; lotInfo: (lotId: string) => LotInfo; today: string; soonDays?: number }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const soon = (() => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + soonDays); return d.toISOString().slice(0, 10); })();
  const rows = productStockRows(lots, areaLots, lotInfo, today).map(r => ({ ...r, p: product(r.productId), sorted: r.listed })).sort((a, b) => (a.p?.code ?? '').localeCompare(b.p?.code ?? ''));
  // Uscite rimandate in cella: solo i lotti dell'area scelta, raggruppate per articolo.
  const areaLot = new Map(areaLots.map(l => [l.id, l]));
  const lateOf = new Map<string, LateRow[]>();
  for (const r of late) if (areaLot.has(r.lotId)) lateOf.set(r.productId, [...(lateOf.get(r.productId) ?? []), r]);
  const toggle = (id: string) => setOpen(s => { const next = new Set(s); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  return <>{filtered && <p className="form-help stock-note">Numeri dell’articolo: tutti i suoi lotti nell’area scelta. Filtro e ricerca scelgono solo quali lotti vedere.</p>}<div className="table-wrap"><table className="data-table stock-table">
    <caption className="sr-only">Giacenza per prodotto, con i lotti in ordine di scadenza</caption>
    <thead><tr><th>Prodotto</th><th className="num">Presenti</th><th className="num">Prenotati</th><th className="num">Disponibili</th><th className="num">Lotti</th><th>Prossima scadenza</th></tr></thead>
    <tbody>{rows.map(r => { const isOpen = open.has(r.productId); const u = r.p?.unit ?? ''; return <Fragment key={r.productId}>
      <tr className={'stock-row' + (isOpen ? ' open' : '')}>
        <td><button className="stock-toggle" aria-expanded={isOpen} onClick={() => toggle(r.productId)}>{isOpen ? <ChevronDown size={18} aria-hidden="true"/> : <ChevronRight size={18} aria-hidden="true"/>}<span>{r.p?.code} · {r.p?.name}</span></button></td>
        <td className="num nowrap" data-label="Presenti">{n(r.present)} {u}</td>
        <td className="num nowrap" data-label="Prenotati">{n(r.reserved)} {u}</td>
        <td className="num nowrap" data-label="Disponibili">{n(r.available)} {u}</td>
        <td className="num nowrap" data-label="Lotti">{!r.total ? r.sorted.length : r.listedStocked === r.total ? r.total : `${r.listedStocked} di ${r.total}`}</td>
        <td className="nowrap" data-label="Prossima scadenza">{r.next ? itDate(r.next) : '—'}</td>
      </tr>
      {lateOf.has(r.productId) && <tr className="stock-lots stock-late"><td colSpan={6}><ul className="stock-lot-list" aria-label={`${r.p?.code}: merce già venduta che parte più tardi, ancora in cella`}>{lateOf.get(r.productId)!.map(x => <li key={`${x.orderId}|${x.n}|${x.lotId}`}>
        <span className="chip amber">in cella, già venduta</span><span className="sr-only">, </span><span>{lateText(x, areaLot.get(x.lotId)?.code ?? '', u)}</span>
      </li>)}</ul></td></tr>}
      {isOpen && <tr className="stock-lots"><td colSpan={6}><ol className="stock-lot-list" aria-label={`Lotti di ${r.p?.code}, prima quelli che scadono prima`}>{r.sorted.map(l => { const info = lotInfo(l.id); const expired = !!l.expiry && l.expiry < today; return <li key={l.id} className={r.firstListed && l.id === r.first?.id ? 'first' : expired ? 'expired' : ''}>
        <span className="stock-lot-code">Lotto {l.code}{r.firstListed && l.id === r.first?.id && <span className="chip green">esce per primo</span>}{expired && <span className="chip red">scaduto</span>}{!expired && l.expiry && l.expiry <= soon && <span className="chip amber">in scadenza</span>}{l.returnRef && <span className="chip amber">reso in quarantena · {l.returnRef}</span>}</span>
        <span>Scadenza {itDate(l.expiry)}</span><span>{l.area}</span>
        <span>Presenti {n(l.quantity)} {u}</span><span>Prenotati {n(info.reserved)}</span>{l.blocked > 0 && <span>Bloccati {n(l.blocked)}</span>}<span>Disponibili {n(info.available)} {u}</span>
      </li>; })}</ol></td></tr>}
    </Fragment>; })}</tbody>
  </table></div></>;
}
