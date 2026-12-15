'use client';
/**
 * Cerca il lotto, vista a colpo d'occhio (pedane P0, 15/12/2026): per ogni articolo del richiamo il conto disegnato
 * (dove è andato il lotto), i giorni (quando) e i clienti (a chi e quanto, con DDT e camion). Sola lettura: i numeri
 * vengono da lib/lot-timeline.ts, calcolato sullo stesso risultato del richiamo. Una colonna sul telefono (390 px),
 * due colonne quando c'è spazio. Testo nero 400 (regola tipografica di AGENTS.md): il colore sta solo nei disegni.
 */
import { useMemo } from 'react';
import { dayText } from '../lib/lot-recall';
import { lotTimeline, partPercent, TIMELINE_WORDS, unknownDayText, type BalancePartKey, type TimelineDeparture } from '../lib/lot-timeline';
import type { RecallItem } from '../lib/lot-recall';

const nf = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const pc = (v: number) => new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 }).format(v) + '%';
const cartoni = (n: number) => `${nf(n)} ${n === 1 ? 'cartone' : 'cartoni'}`;

/** Colore di ogni parte del conto: identità fissa, mai per posizione. «mancano» è a righe, con la scritta accanto. */
const PART_FILL: Record<BalancePartKey, string> = {
  shipped: 'var(--primary)',
  stock: 'var(--ink-oven)',
  scrapped: 'var(--wheat)',
  consumed: '#b9832a',
  adjustedOut: 'var(--line-strong)',
  missing: 'repeating-linear-gradient(135deg, var(--stop) 0 4px, var(--stop-soft) 4px 8px)',
};

const CSS = `
.lrv{display:grid;gap:16px;padding:14px;border:1px solid var(--line);border-radius:var(--radius-m);background:var(--paper)}
.lrv,.lrv *{color:#000;font-weight:400}
.lrv h4{margin:0;font-size:1rem}
.lrv-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 14px}
.lrv-head p{margin:0}
.lrv-bar{display:flex;gap:2px;height:22px;border-radius:4px;overflow:hidden;background:var(--canvas)}
.lrv-bar span{display:block;min-width:3px;height:100%}
.lrv-legend{display:flex;flex-wrap:wrap;gap:6px 18px;margin:0;padding:0;list-style:none}
.lrv-legend li{display:flex;align-items:center;gap:7px;font-variant-numeric:tabular-nums}
.lrv-sw{flex:none;width:12px;height:12px;border-radius:3px}
.lrv-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:18px 28px;align-items:start}
.lrv-col{display:grid;gap:10px;min-width:0}
.lrv-days{position:relative;display:grid;gap:12px;margin:0;padding:0 0 0 22px;list-style:none}
.lrv-days::before{content:"";position:absolute;left:5px;top:8px;bottom:8px;width:2px;background:var(--line)}
.lrv-day{position:relative;display:grid;gap:4px}
.lrv-day::before{content:"";position:absolute;left:-22px;top:5px;width:12px;height:12px;border-radius:50%;background:var(--paper);border:2px solid var(--ink-oven);box-sizing:border-box}
.lrv-day.out::before{background:var(--primary);border-color:var(--primary)}
.lrv-day time{font-size:1.05rem;font-variant-numeric:tabular-nums}
.lrv-ev{margin:0;overflow-wrap:anywhere}
.lrv-ev small{display:block;font-size:.88rem}
.lrv-note{display:inline-block;margin:2px 6px 0 0;padding:1px 8px;border-radius:999px;border:1px solid #f3d9a0;background:var(--warn-soft);font-size:.85rem}
.lrv-note.red{border-color:#f2c2bf;background:var(--stop-soft)}
.lrv-off{text-decoration:line-through;text-decoration-thickness:1px}
.lrv-who{display:grid;gap:12px;margin:0;padding:0;list-style:none}
.lrv-cust{display:grid;gap:4px;min-width:0}
.lrv-cust-top{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
.lrv-cust-top span:first-child{overflow-wrap:anywhere}
.lrv-cust-top span:last-child{flex:none;font-variant-numeric:tabular-nums}
.lrv-track{height:10px;border-radius:3px;background:var(--canvas);overflow:hidden}
.lrv-track span{display:block;height:100%;min-width:3px;border-radius:3px;background:var(--primary)}
.lrv-cust small{font-size:.88rem;overflow-wrap:anywhere}
`;

function DepartureLine({ x, withCustomer }: { x: TimelineDeparture; withCustomer: boolean }) {
  const where = [x.document, x.truck ? `camion ${x.truck}` : ''].filter(Boolean).join(' · ');
  return <p className="lrv-ev">
    <span className={x.counted ? undefined : 'lrv-off'}>{TIMELINE_WORDS.departed} · {cartoni(x.cartons)}{withCustomer ? ` a ${x.customer}` : ''}</span>
    <small>{withCustomer ? where : [dayText(x.date), where].filter(Boolean).join(' · ')}</small>
    {x.notes.map(t => <span key={t} className={'lrv-note' + (x.counted ? '' : ' red')}>{t}</span>)}
  </p>;
}

export function LotRecallVisual({ item }: { item: RecallItem }) {
  const t = useMemo(() => lotTimeline(item), [item]);
  const b = t.balance;
  const unit = t.unit ? ' ' + t.unit : '';
  const max = t.customers[0]?.cartons ?? 0;
  const outDays = t.days.filter(d => d.cartonsOut > 0).length;
  const unknownDay = unknownDayText(t);
  /** Quanto, nella riga del giorno dal codice: in cartoni se l'articolo è a cartoni, altrimenti nella sua unità. */
  const amount = (n: number) => !t.unit || t.unit === 'CRT' ? cartoni(n) : `${nf(n)} ${t.unit}`;
  const summary = `${b.enteredLabel} ${nf(b.entered)}${unit}: ` + b.parts.map(p => `${p.label} ${nf(p.value)}`).join(', ');
  return <section className="lrv" aria-label={`${TIMELINE_WORDS.title}, articolo ${item.code}`} data-lot-visual={item.productId}>
    <style>{CSS}</style>
    <div className="lrv-head">
      <h4>{TIMELINE_WORDS.balance}</h4>
      <p>{b.enteredLabel} {nf(b.entered)}{unit}{t.totals.customers ? ` · ${t.totals.customers === 1 ? '1 cliente' : `${t.totals.customers} clienti`} · partito in ${outDays === 1 ? '1 giorno' : `${outDays} giorni`}` : ''}</p>
    </div>
    <div className="lrv-bar" role="img" aria-label={summary}>
      {b.parts.map(p => <span key={p.key} data-part={p.key} title={`${p.label}: ${nf(p.value)}${unit} (${pc(partPercent(p.value, b.scale))})`} style={{ flexGrow: p.value, flexBasis: 0, background: PART_FILL[p.key] }}/>)}
    </div>
    <ul className="lrv-legend" aria-hidden="true">
      {b.parts.map(p => <li key={p.key}><span className="lrv-sw" style={{ background: PART_FILL[p.key] }}/>{p.label} {nf(p.value)}{unit} · {pc(partPercent(p.value, b.scale))}</li>)}
    </ul>
    <div className="lrv-cols">
      <div className="lrv-col">
        <h4>{TIMELINE_WORDS.when}</h4>
        {unknownDay && <p className="lrv-ev">{unknownDay}</p>}
        {t.days.length > 0 && <ol className="lrv-days">
          {t.days.map(d => <li key={d.day} className={'lrv-day' + (d.departures.length ? ' out' : '')}>
            <time dateTime={d.day}>{dayText(d.day)}</time>
            {d.fromCode && <p className="lrv-ev">{TIMELINE_WORDS.produced}{d.codeQuantity ? ` · ${amount(d.codeQuantity)}` : ''}<small>{TIMELINE_WORDS.fromCodeNote}</small></p>}
            {d.production.map((p, i) => <p key={'p' + i} className="lrv-ev">{TIMELINE_WORDS.produced} · {cartoni(p.cartons)}{p.scrapCartons ? ` (scarti ${nf(p.scrapCartons)})` : ''}{p.active ? ` · ${TIMELINE_WORDS.inProgress}` : ''}{p.ident ? <small>IDENT. {p.ident}</small> : null}</p>)}
            {d.departures.map(x => <DepartureLine key={`${x.orderId}-${x.n}`} x={x} withCustomer/>)}
          </li>)}
        </ol>}
      </div>
      <div className="lrv-col">
        <h4>{TIMELINE_WORDS.who}</h4>
        {t.customers.length ? <ul className="lrv-who">
          {t.customers.map(c => <li key={c.key} className="lrv-cust">
            <div className="lrv-cust-top"><span>{c.name}</span><span>{cartoni(c.cartons)}</span></div>
            <div className="lrv-track" aria-hidden="true"><span style={{ width: `${max ? (c.cartons / max) * 100 : 0}%` }}/></div>
            {c.departures.map(x => <small key={`${x.orderId}-${x.n}`}>{[x.document.includes(dayText(x.date)) ? '' : dayText(x.date), cartoni(x.cartons), x.document, x.truck ? `camion ${x.truck}` : ''].filter(Boolean).join(' · ')}</small>)}
          </li>)}
        </ul> : <p className="lrv-ev">{TIMELINE_WORDS.noDepartures}</p>}
      </div>
    </div>
  </section>;
}
