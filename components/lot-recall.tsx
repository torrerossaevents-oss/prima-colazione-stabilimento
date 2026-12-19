'use client';
/**
 * Richiamo di un lotto (carichi 5/9, dal 11/12/2026): chi l'ha ricevuto (con telefono), giacenza, ordini aperti,
 * lavorazioni, altri movimenti e conto del lotto; conta in cella; simulazione con ora di inizio e di fine; stampa e
 * CSV. Sola lettura. Fuori prova legge GET /api/workspace/recall (anche l'archivio); in prova non chiama mai il server:
 * calcola nel browser con i dati di prova (lib/lot-recall.ts, lo stesso calcolo del server).
 * F10 (flusso completo): tre ricerche, come le ha chieste Teo: articolo + lotto, solo lotto, solo articolo (codice) con
 * periodo e cliente (lib/trace-search.ts, components/product-trace.tsx). Nella riga di chi l'ha ricevuto: pedana, merce
 * non partita o che parte più tardi, «da correggere in TeamSystem»; in testa all'articolo il giorno di produzione.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CircleAlert, Download, Printer, Search, X } from 'lucide-react';
import { todayRome, type State } from '../lib/domain';
import {
  balanceText, carriedText, dayText, exitNotes, fullTraceText, lotFormatNote, MOVE_KIND_NAMES, movesFromAudit, normalizeLotQuery, NOT_LEFT_TEXT, ORDER_STATUS_NAMES, palletsText, producedText, recallCsv, recallCsvName, recallItemLine,
  recallFormError, recallLimitsText, recallNoContactText, recallLot, recallPages, recallReceivedName, recallSearchLine, recallTempText, recallTitle, receivedThirdLine, receivedThirdText, RECALL_FAILED_TEXT, RECALL_SECTIONS, RECALL_TRIAL_TEXT,
  simulationText, stampText, timeText, vehicleText, type RecallBlock, type RecallItem, type RecallResult,
} from '../lib/lot-recall';
import { describeError, request } from '../lib/client-api';
import { pageOutdated, PAGE_OUTDATED_TEXT } from '../lib/app-version';
import { trialFileName } from '../lib/trial';
import { lockScroll } from '../lib/scroll-lock';
import { productHistory, traceDefaultFrom, tracePeriod, type TraceResult } from '../lib/trace-search';
import { ProductTraceResult } from './product-trace';
import { PEDANE } from '../lib/pedane-parole';
import ItemCombo from './item-combo';
import { LotRecallVisual } from './lot-recall-visual';
import { recallOrderIds, recallPalletData, type RecallPallets } from '../lib/lot-timeline';
import { lotAfterPick } from '../lib/item-search';

const nf = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + nf(Math.abs(v));
const orderCode = (id: string) => id.slice(0, 8).toUpperCase();
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const moveDay = (at: string) => dayText(DAY_ONLY.test(at) ? at : todayRome(at));
const moveTime = (at: string) => DAY_ONLY.test(at) ? '' : 'alle ' + timeText(at);

/** Cosa va in stampa: il risultato, la conta in cella scritta a schermo, la simulazione con le sue ore. */
export type RecallPrintJob = { result: RecallResult; trial: boolean; counted: Record<string, number | undefined>; simulation?: { startedAt: string }; printedAt: string };

/** Cosa cerca la ricerca con i campi di adesso (F10): lo dice sotto il modulo, prima di premere «Cerca». */
function searchHint(lot: string, product: { code: string; name: string } | undefined): string {
  if (lot && product) return `Cerchi il lotto ${lot} dell’articolo ${product.code} · ${product.name}: chi l’ha ricevuto, cosa resta in cella e il conto del lotto.`;
  if (lot) return `Cerchi il lotto ${lot} in tutti gli articoli che lo hanno.`;
  if (product) return `Cerchi le uscite di ${product.code} · ${product.name} nel periodo: a chi, quanto, con quale documento, camion e pedana; produzione e resi.`;
  return 'Scrivi un lotto, scegli un articolo, oppure tutte e due.';
}

function download(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = trialFileName(name); a.click(); URL.revokeObjectURL(url);
}

/** Conta in cella: differenza fra la giacenza contata e quella del gestionale. */
const countDiff = (counted: number | undefined, stock: number) => counted === undefined ? undefined : counted - stock;

function ItemTables({ item }: { item: RecallItem }) {
  const u = item.unit;
  return <>
    <h4 className="recall-table-title">Chi l’ha ricevuto</h4>
    {item.received.length ? <div className="table-wrap"><table className="data-table recall-table">
      <thead><tr><th>Cliente (codice)</th><th>Telefono</th><th>Destinazione</th><th>Documento</th><th>Partito il</th><th className="num">CRT</th><th>Mezzo e pedana</th>{item.received.some(x => typeof x.tempC === 'number' || x.nc) && <th className="num">°C</th>}</tr></thead>
      <tbody>{item.received.map(x => <tr key={`${x.orderId}-${x.n}`}>
        <td>{x.customer}{x.customerCode ? ` (${x.customerCode})` : ''}{x.email && <small className="recall-sub">{x.email}</small>}</td>
        <td>{x.phone ? <a className="recall-phone" href={`tel:${x.phone.replace(/[^\d+]/g, '')}`}>{x.phone}</a> : <span className="recall-missing">non in anagrafica</span>}</td>
        <td>{x.destination || '—'}</td>
        <td>{x.document}<small className="recall-sub">ordine {orderCode(x.orderId)} · uscita {x.n}{x.time ? ` · partito alle ${x.time}` : ''}{x.failed ? ` · ${RECALL_FAILED_TEXT}` : ''}{x.corrected ? ' · lotto corretto dopo la partenza' : ''}{x.carried?.length ? ` · ${carriedText(x.carried)}` : ''}</small>{exitNotes(x).length > 0 && <span className="recall-flags">{exitNotes(x).map(t => <span key={t} className={'chip ' + (t === NOT_LEFT_TEXT ? 'red' : 'amber')}>{t}</span>)}</span>}</td>
        <td>{dayText(x.date)}</td>
        <td className="num">{nf(x.cartons)}</td>
        <td>{vehicleText(x) || '—'}{palletsText(x) && <small className="recall-sub">{palletsText(x)}</small>}</td>
        {item.received.some(y => typeof y.tempC === 'number' || y.nc) && <td className="num">{typeof x.tempC === 'number' ? recallTempText(x.tempC) : '—'}{x.nc && <span className="chip red recall-nc">NON CONFORME</span>}</td>}
      </tr>)}</tbody>
    </table></div> : <p className="recall-empty">{RECALL_SECTIONS.received.empty}</p>}
    <div className="recall-grid">
      <div>
        <h4 className="recall-table-title">Ancora in magazzino</h4>
        {item.inStock.length ? <div className="table-wrap"><table className="data-table recall-table">
          <thead><tr><th>Area</th><th>TMC</th><th className="num">Giacenza</th><th className="num">Bloccati</th><th className="num">Prenotati</th></tr></thead>
          <tbody>{item.inStock.map(s => <tr key={s.lotId}><td>{s.area}</td><td>{dayText(s.expiry) || '—'}</td><td className="num">{nf(s.quantity)} {u}</td><td className="num">{nf(s.blocked)}</td><td className="num">{nf(s.reserved)}</td></tr>)}</tbody>
        </table></div> : <p className="recall-empty">{RECALL_SECTIONS.stock.empty}</p>}
      </div>
      <div>
        <h4 className="recall-table-title">Ordini aperti che lo prenotano</h4>
        {item.openOrders.length ? <div className="table-wrap"><table className="data-table recall-table">
          <thead><tr><th>Cliente</th><th>Ordine</th><th>Stato</th><th className="num">Quantità</th></tr></thead>
          <tbody>{item.openOrders.map(o => <tr key={o.orderId}><td>{o.customer}</td><td>{orderCode(o.orderId)}</td><td>{ORDER_STATUS_NAMES[o.status]}</td><td className="num">{nf(o.quantity)} {u}</td></tr>)}</tbody>
        </table></div> : <p className="recall-empty">{RECALL_SECTIONS.open.empty}</p>}
      </div>
    </div>
    <h4 className="recall-table-title">Lavorazioni</h4>
    {item.sessions.length ? <div className="table-wrap"><table className="data-table recall-table">
      <thead><tr><th>Giorno</th><th>IDENT.</th><th>Operatore</th><th className="num">Cartoni</th><th className="num">Scarti</th></tr></thead>
      <tbody>{item.sessions.map((s, i) => <tr key={i}><td>{dayText(s.day)}{s.status === 'active' ? ' · in corso' : ''}</td><td>{s.ident || '—'}</td><td>{s.operator || '—'}</td><td className="num">{nf(s.cartons)}</td><td className="num">{nf(s.scrapCartons)}</td></tr>)}</tbody>
    </table></div> : <p className="recall-empty">{RECALL_SECTIONS.session.empty}</p>}
    <h4 className="recall-table-title">Altri movimenti</h4>
    {item.otherMoves.length ? <div className="table-wrap"><table className="data-table recall-table">
      <thead><tr><th>Quando</th><th>Tipo</th><th>Motivo e dettaglio</th><th className="num">Quantità</th></tr></thead>
      <tbody>{item.otherMoves.map((m, i) => <tr key={i}><td>{stampText(m.at)}{m.day && <small className="recall-sub">documento del {dayText(m.day)}</small>}</td><td>{MOVE_KIND_NAMES[m.kind]}</td><td className="recall-detail">{m.detail}</td><td className="num">{signed(m.delta)} {u}</td></tr>)}</tbody>
    </table></div> : <p className="recall-empty">{RECALL_SECTIONS.move.empty}</p>}
  </>;
}

function ItemCard({ item, counted, onCount, pallets, visual }: { item: RecallItem; counted?: number; onCount: (v: number | undefined) => void; pallets?: RecallPallets; visual: boolean }) {
  const b = item.balance; const t = balanceText(b, item.unit); const diff = countDiff(counted, b.stock);
  const [draft, setDraft] = useState(counted === undefined ? '' : String(counted));
  return <section className="recall-item" aria-label={`Articolo ${item.code}`}>
    <header className="recall-item-head"><h3>{item.code} · {item.name}</h3><span>Lotto {item.lot}{item.expiries.length ? ` · TMC ${item.expiries.map(dayText).join(', ')}` : ''} · {producedText(item)}</span></header>
    <div className={'recall-balance ' + (b.ok ? 'ok' : 'warn')} role="group" aria-label="Conto del lotto">
      <span className="recall-balance-title">Conto del lotto</span>
      <p className="recall-balance-eq">{t.equation}</p>
      <p className="recall-balance-verdict">{b.ok ? 'Il conto torna.' : t.verdict + '.'}</p>
    </div>
    {/* Pedane P0: a chi, quando, quanto, a colpo d'occhio (lib/lot-timeline.ts). */}
    {/* Pedane P8: con l'interruttore acceso anche le pedane del lotto (partite, ancora qui, da controllare). */}
    {/* M8 (revisione #89): a interruttore spento la vista è quella di prima, senza disegno. */}
    {visual && <LotRecallVisual item={item} pallets={pallets}/>}
    <div className="recall-count">
      <label className="field"><span>Giacenza contata in cella ({item.unit || 'unità'})</span>
        <input inputMode="numeric" value={draft} placeholder="Conta e scrivi" onChange={e => {
          const v = e.target.value.replace(/[^\d]/g, ''); setDraft(v); onCount(v === '' ? undefined : Number(v));
        }}/></label>
      <p className="recall-count-diff" aria-live="polite">{diff === undefined ? `Nel gestionale: ${nf(b.stock)} ${item.unit}.` : diff === 0 ? `Nel gestionale: ${nf(b.stock)} ${item.unit}. Uguale alla conta.` : `Nel gestionale: ${nf(b.stock)} ${item.unit}. Differenza ${signed(diff)} ${item.unit}: da verificare.`}</p>
    </div>
    <ItemTables item={item}/>
  </section>;
}

/** Pannello del richiamo: ricerca, risultato, conta, stampa (con onPrint) e CSV. Lo usa la finestra «Cerca il lotto» (dal P8 l'unica: la scheda di «Carichi» non c'è più). */
export function LotRecallPanel({ state, today, trial, onPrint, visual = true }: { state: State; today: string; trial: boolean; onPrint?: (job: RecallPrintJob) => void; visual?: boolean }) {
  const [lot, setLot] = useState('');
  const [productId, setProductId] = useState('');
  const lotFromPick = useRef('');
  // Testo scritto nel campo «Articolo» senza scegliere una voce (richiesta di Teo del 15/12/2026).
  const [productText, setProductText] = useState('');
  const [simulation, setSimulation] = useState(false);
  // La simulazione segna l'ora di inizio all'apertura del richiamo.
  const [openedAt] = useState(() => new Date().toISOString());
  const [result, setResult] = useState<RecallResult | null>(null);
  /** Pedane del lotto (P8): assenti con l'interruttore spento. */
  const [pallets, setPallets] = useState<RecallPallets | undefined>(undefined);
  const [trace, setTrace] = useState<TraceResult | null>(null);
  // Ricerca per articolo (F10): periodo di base 3 mesi fino a oggi, cliente facoltativo.
  const [from, setFrom] = useState(() => traceDefaultFrom(today));
  const [to, setTo] = useState(today);
  const [customer, setCustomer] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [outdated, setOutdated] = useState(false);
  const [counted, setCounted] = useState<Record<string, number | undefined>>({});
  const sequence = useRef(0);
  const products = useMemo(() => [...state.products].sort((a, b) => a.code.localeCompare(b.code, 'it')), [state.products]);
  const lotQuery = normalizeLotQuery(lot);
  const chosen = products.find(p => p.id === productId);
  const byProduct = !lotQuery && Boolean(chosen);
  // Collaudo C+D (F10): il risultato vale solo per i campi con cui si è cercato; se cambiano, sparisce (e non si stampa)
  // finché non si preme di nuovo «Cerca». Tornando ai campi di prima, ricompare.
  const searchKey = JSON.stringify(byProduct ? ['articolo', productId, from, to, customer.trim()] : ['lotto', lotQuery, productId]);
  const [searchedKey, setSearchedKey] = useState('');
  const stale = Boolean(result || trace) && searchedKey !== searchKey;
  const formatNote = lotFormatNote(lotQuery);

  async function searchProduct(run: number) {
    const period = tracePeriod({ from, to }, today);
    if ('error' in period) { setError(period.error); return; }
    const who = customer.trim();
    if (who.length > 80) { setError('Scrivi al massimo 80 caratteri per il cliente.'); return; }
    if (trial) {
      setTrace(productHistory({ state, productId, ...period, ...(who ? { customer: who } : {}), moves: movesFromAudit(state.audit), archiveIncluded: false, today, now: new Date().toISOString() }));
      return;
    }
    setLoading(true);
    try {
      const res = await request(`/api/workspace/recall?productId=${encodeURIComponent(productId)}&from=${period.from}&to=${period.to}${who ? '&customer=' + encodeURIComponent(who) : ''}`, {}, 30_000);
      const type = res.headers.get('content-type') || '';
      if (res.redirected || !type.includes('application/json')) throw new Error('Risposta inattesa dal server (forse l’accesso è scaduto): ricarica la pagina e riprova.');
      const data = await res.json() as TraceResult & { error?: string; appVersion?: string };
      if (run !== sequence.current) return;
      setOutdated(pageOutdated(data.appVersion));
      if (!res.ok || data.kind !== 'product' || !Array.isArray(data.sales)) throw new Error(data.error || 'Impossibile leggere la ricerca per articolo.');
      setTrace(data);
    } catch (err) { if (run === sequence.current) setError(describeError(err, 'Impossibile leggere la ricerca per articolo.')); }
    finally { if (run === sequence.current) setLoading(false); }
  }

  async function search(e?: FormEvent) {
    e?.preventDefault();
    const q = lotQuery;
    const invalid = recallFormError({ lot: q, productId, productText });
    if (invalid) { setError(invalid); return; }
    const run = ++sequence.current;
    setError(''); setResult(null); setPallets(undefined); setTrace(null); setCounted({}); setSearchedKey(searchKey);
    if (!q) { await searchProduct(run); return; }
    if (trial) {
      // In prova nessuna chiamata al server: lo stesso calcolo, nel browser, con i dati di prova.
      const found = recallLot({ state, lot: q, productId: productId || undefined, moves: movesFromAudit(state.audit), archiveIncluded: false, today, now: new Date().toISOString() });
      setResult(found);
      setPallets(recallPalletData(state, found.items.flatMap(i => i.ids), recallOrderIds(found.items)));
      return;
    }
    setLoading(true);
    try {
      const res = await request(`/api/workspace/recall?lot=${encodeURIComponent(q)}${productId ? '&productId=' + encodeURIComponent(productId) : ''}`, {}, 30_000);
      const type = res.headers.get('content-type') || '';
      if (res.redirected || !type.includes('application/json')) throw new Error('Risposta inattesa dal server (forse l’accesso è scaduto): ricarica la pagina e riprova.');
      const data = await res.json() as RecallResult & { error?: string; appVersion?: string; pallets?: RecallPallets };
      if (run !== sequence.current) return;
      setOutdated(pageOutdated(data.appVersion));
      if (!res.ok || !Array.isArray(data.items)) throw new Error(data.error || 'Impossibile leggere il richiamo.');
      setResult(data);
      setPallets(data.pallets && Array.isArray(data.pallets.pallets) ? data.pallets : undefined);
    } catch (err) { if (run === sequence.current) setError(describeError(err, 'Impossibile leggere il richiamo.')); }
    finally { if (run === sequence.current) setLoading(false); }
  }

  // Chi l'ha ricevuto davvero: un'uscita «non parte più» non conta (F10).
  const customers = result ? new Set(result.items.flatMap(i => i.received.filter(x => !x.notLeft).map(x => x.customerCode ?? x.customer))).size : 0;
  return <div className="recall-panel">
    <form className={'recall-search' + (byProduct ? ' by-product' : '')} onSubmit={search} role="search" aria-label="Cerca nello storico per lotto o per articolo" aria-describedby="recall-hint">
      <label className="field recall-lot"><span>Lotto</span><input value={lot} onChange={e => setLot(e.target.value)} placeholder="261204 oppure L 261204" autoComplete="off" spellCheck={false} maxLength={90} autoFocus/></label>
      <ItemCombo className="recall-product" label="Articolo" products={products} lots={state.lots} value={productId} emptyOption="Tutti gli articoli (cerca solo il lotto)"
        placeholder="Codice, descrizione, EAN o lotto" onText={setProductText} onPick={p => {
          // Lotto messo da una scelta nel campo «Articolo»: si svuota se l'articolo si cancella (lib/item-search.ts).
          setProductId(p.productId); const next = lotAfterPick(lot, lotFromPick.current, p); lotFromPick.current = next.fromPick; setLot(next.lot);
        }}/>
      {byProduct ? <fieldset className="field recall-period"><legend>Periodo e cliente</legend><div className="recall-period-fields">
        <label className="field"><span>Dal</span><input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} required/></label>
        <label className="field"><span>Al</span><input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} required/></label>
        <label className="field recall-customer"><span>Cliente (facoltativo)</span><input value={customer} onChange={e => setCustomer(e.target.value)} placeholder="Nome o codice" autoComplete="off" maxLength={90}/></label>
      </div></fieldset> : <fieldset className="field segmented-field recall-mode"><legend>Tipo</legend><div className="segmented" role="radiogroup">
        <label className={!simulation ? 'active' : ''}><input type="radio" name="recall-mode" checked={!simulation} onChange={() => setSimulation(false)}/>Richiamo vero</label>
        <label className={simulation ? 'active' : ''}><input type="radio" name="recall-mode" checked={simulation} onChange={() => setSimulation(true)}/>Simulazione</label>
      </div></fieldset>}
      <button type="submit" className="button primary recall-go" disabled={loading}><Search size={17} aria-hidden="true"/>Cerca</button>
    </form>
    <p id="recall-hint" className="recall-hint">{searchHint(lotQuery, chosen)}</p>
    {formatNote && <p className="recall-note" role="note">{formatNote}</p>}
    {stale && <p className="recall-note" role="status">Hai cambiato la ricerca: premi «Cerca» per vedere il risultato nuovo. Quello di prima non si stampa.</p>}
    {trial && <p className="recall-note" role="note">{RECALL_TRIAL_TEXT}</p>}
    {simulation && !byProduct && <p className="recall-note sim" role="note">Simulazione iniziata alle {timeText(openedAt)}: la stampa scrive «SIMULAZIONE – NON È UN RICHIAMO» con l’ora di inizio e quella di fine. Fai la prova con il cronometro: dalla domanda alla stampa al massimo 5 minuti.</p>}
    {loading && <p className="recall-wait" role="status">Cerco anche negli ordini archiviati…</p>}
    {outdated && <div className="catalog-error recall-error" role="alert"><CircleAlert size={19} aria-hidden="true"/><span>{PAGE_OUTDATED_TEXT}</span></div>}
    {error && <div className="catalog-error recall-error" role="alert"><CircleAlert size={19} aria-hidden="true"/><span>{error}</span></div>}
    {trace && !stale && <ProductTraceResult result={trace} onCsv={download}/>}
    {result && !stale && <div className="recall-result" aria-live="polite">
      <div className="recall-summary">
        <h3>{recallTitle(result.lot)}</h3>
        <p>{result.items.length ? `${result.items.length === 1 ? '1 articolo' : `${result.items.length} articoli`} · ${customers === 1 ? '1 cliente l’ha ricevuto' : `${customers} clienti l’hanno ricevuto`}` : `Il lotto ${result.lot} non è nel gestionale${result.archiveIncluded ? ', nemmeno nell’archivio' : ''}: controlla i DDT in TeamSystem.`}</p>
        <p>{recallSearchLine(result)}</p>
        <p>{fullTraceText(result.fullTraceSince)}</p>
        <p className={result.truncated ? 'recall-truncated' : ''}>{recallLimitsText(result)}</p>
      </div>
      {result.items.map(item => <ItemCard key={result.generatedAt + item.productId} item={item} pallets={pallets} visual={visual} counted={counted[item.productId]} onCount={v => setCounted(c => ({ ...c, [item.productId]: v }))}/>)}
      <div className="recall-actions">
        {onPrint && <button type="button" className="button primary" onClick={() => onPrint({ result, trial, counted, printedAt: new Date().toISOString(), ...(simulation ? { simulation: { startedAt: openedAt } } : {}) })}><Printer size={17} aria-hidden="true"/>Stampa il richiamo</button>}
        <button type="button" className="button secondary" onClick={() => download(recallCsvName(result, { simulation }), recallCsv(result, simulation ? { simulation: { startedAt: openedAt, endedAt: new Date().toISOString() } } : {}))}><Download size={17} aria-hidden="true"/>Scarica CSV</button>
      </div>
    </div>}
  </div>;
}

/* ---------- Stampa: pagine A4 con blocchi ad altezza fissa (lib/lot-recall.ts, recallPages) ---------- */

function Cell({ top, bottom, className, wrap }: { top: string; bottom?: string; className?: string; wrap?: boolean }) {
  return <div className={'recall-p-cell' + (className ? ' ' + className : '')}><span className={wrap ? 'wrap' : undefined}>{top}</span>{bottom !== undefined && <span>{bottom}</span>}</div>;
}

function PrintBlock({ block, job }: { block: RecallBlock; job: RecallPrintJob }) {
  const style = { height: `${block.mm}mm` };
  const item = block.item >= 0 ? job.result.items[block.item] : undefined;
  if (block.kind === 'empty') return <p className="recall-p-empty" style={style}>{block.text}</p>;
  if (!item) return null;
  // Senza temperature registrate la colonna «°C» resta vuota anche sulla carta (come a video).
  const hasTemp = item.received.some(x => typeof x.tempC === 'number');
  if (block.kind === 'intro') {
    const t = balanceText(item.balance, item.unit); const counted = job.counted[item.productId]; const diff = countDiff(counted, item.balance.stock);
    return <div className="recall-p-intro" style={style}>
      <p className="recall-p-item">{recallItemLine(item)}</p>
      <p>{producedText(item)}</p>
      <p>{recallSearchLine(job.result)}</p>
      <p className="recall-p-trace">{fullTraceText(job.result.fullTraceSince)}</p>
      {job.result.truncated && <p className="recall-p-trace">{recallLimitsText(job.result)}</p>}
      {block.item === 0 && recallNoContactText(job.result) && <p className="recall-p-trace">{recallNoContactText(job.result)}</p>}
      <div className="recall-p-balance"><span>CONTO DEL LOTTO</span><span>{t.equation}{item.balance.ok ? `: ${t.verdict}` : '.'}</span>{!item.balance.ok && <span>{t.verdict}.</span>}</div>
      <p className="recall-p-count">Giacenza contata in cella {counted === undefined ? <span className="recall-p-line"/> : nf(counted)} {item.unit} · differenza {diff === undefined ? <span className="recall-p-line"/> : `${signed(diff)} ${item.unit}`}</p>
    </div>;
  }
  if (block.kind === 'section') return <div className={'recall-p-section recall-p-' + sectionKind(block.title)} style={style}>
    <p className="recall-p-title">{block.title}</p>
    <div className="recall-p-row recall-p-headrow">{block.head.map(h => { const [a, b] = h.split(' / '); return <Cell key={h} top={a} bottom={b === '°C' && !hasTemp ? '' : b ?? ''}/>; })}</div>
  </div>;
  const u = item.unit;
  if (block.kind === 'received') {
    const x = item.received[block.index];
    return <div className="recall-p-row recall-p-received" style={style}>
      <Cell top={recallReceivedName(x)} bottom={x.phone ?? 'telefono non in anagrafica'} wrap/>
      <Cell top={x.destination || '—'} bottom={x.document}/>
      <Cell top={dayText(x.date)} bottom={[vehicleText(x), x.pallets ? x.pallets : ''].filter(Boolean).join(' · ') || '—'}/>
      <Cell top={nf(x.cartons)} bottom={typeof x.tempC === 'number' ? recallTempText(x.tempC) : hasTemp ? '—' : ''} className="num"/>
      {receivedThirdLine(x) && <p className="recall-p-third">{receivedThirdText(x)}</p>}
    </div>;
  }
  if (block.kind === 'stock') {
    const s = item.inStock[block.index];
    return <div className="recall-p-row recall-p-stock" style={style}><Cell top={s.area} bottom="" wrap/><Cell top={dayText(s.expiry) || '—'} bottom=""/><Cell top={`${nf(s.quantity)} ${u}`} bottom="" className="num"/><Cell top={`${nf(s.blocked)} / ${nf(s.reserved)}`} bottom="" className="num"/></div>;
  }
  if (block.kind === 'open') {
    const o = item.openOrders[block.index];
    return <div className="recall-p-row recall-p-open" style={style}><Cell top={o.customer} bottom="" wrap/><Cell top={orderCode(o.orderId)} bottom=""/><Cell top={ORDER_STATUS_NAMES[o.status]} bottom=""/><Cell top={`${nf(o.quantity)} ${u}`} bottom="" className="num"/></div>;
  }
  if (block.kind === 'session') {
    const s = item.sessions[block.index];
    return <div className="recall-p-row recall-p-session" style={style}><Cell top={dayText(s.day)} bottom=""/><Cell top={s.ident || '—'} bottom=""/><Cell top={s.operator || '—'} bottom=""/><Cell top={`${nf(s.cartons)} / ${nf(s.scrapCartons)}`} bottom="" className="num"/></div>;
  }
  const m = item.otherMoves[block.index];
  // F10: con la data del documento (Move.day) in alto quella, sotto il giorno della registrazione.
  return <div className="recall-p-row recall-p-move" style={style}><Cell top={m.day ? dayText(m.day) : moveDay(m.at)} bottom={m.day ? 'registrato il ' + moveDay(m.at).slice(0, 5) : moveTime(m.at)}/><Cell top={MOVE_KIND_NAMES[m.kind]} bottom=""/><p className="recall-p-cell recall-p-detail">{m.detail}</p><Cell top={`${signed(m.delta)} ${u}`} bottom="" className="num"/></div>;
}
function sectionKind(title: string): string {
  const entry = Object.entries(RECALL_SECTIONS).find(([, s]) => s.title === title);
  return entry ? entry[0] : 'received';
}

/** Blocco di stampa (figlio diretto di .app-shell, classe pick-print): pagine .pick-page divise dal programma. */
export function RecallPrint({ job }: { job: RecallPrintJob }) {
  const pages = recallPages(job.result, { trial: job.trial, simulation: Boolean(job.simulation) });
  return <div className="pick-print" data-kind="recall">
    {pages.map((blocks, i) => <section key={i} className="pick-page recall-page">
      <header className="recall-p-head"><p className="recall-p-h1">{recallTitle(job.result.lot)}</p><p className="recall-p-stamp"><span>Stampato il {stampText(job.printedAt)}</span><span>pag. {i + 1} di {pages.length}</span></p></header>
      {job.trial && <p className="recall-p-trial">MODALITÀ PROVA – NON È UN DOCUMENTO VERO</p>}
      {job.simulation && <p className="recall-p-sim rev">{simulationText(job.simulation.startedAt, job.printedAt)}</p>}
      {blocks.map((b, k) => <PrintBlock key={k} block={b} job={job}/>)}
      {i === pages.length - 1 && <p className="recall-p-sign">Verificato da <span className="recall-p-line long"/> il <span className="recall-p-line"/></p>}
    </section>)}
  </div>;
}

/**
 * Finestra «Cerca il lotto» (P8): l'unico ingresso è il tasto fisso in alto a destra di ogni pagina (stabilimento-app.tsx);
 * stesso pannello, Esc e «Indietro» chiudono; stampa come il foglio.
 */
export function LotRecallDialog({ state, today, trial, onClose, pallets = true }: { state: State; today: string; trial: boolean; onClose: () => void; pallets?: boolean }) {
  const dialogRef = useRef<HTMLElement>(null);
  const [job, setJob] = useState<RecallPrintJob | null>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const unlock = lockScroll();
    return () => { unlock(); before?.focus?.(); };
  }, []);
  useEffect(() => {
    // Esc già usato da un campo (per esempio per chiudere l'elenco dell'articolo) non chiude la finestra.
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onClose(); } };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose]);
  // Come la stampa del foglio: si disegna il blocco, si apre la stampa del browser, dopo la stampa si toglie.
  useEffect(() => {
    if (!job) return;
    const body = document.body; body.classList.add('printing-pick');
    const finish = () => { body.classList.remove('printing-pick'); window.removeEventListener('afterprint', finish); setJob(null); };
    window.addEventListener('afterprint', finish);
    const frame = requestAnimationFrame(() => window.print());
    return () => { cancelAnimationFrame(frame); window.removeEventListener('afterprint', finish); body.classList.remove('printing-pick'); };
  }, [job]);
  return <>
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="recall-title" className="modal recall-modal">
        <header><div><h2 id="recall-title">{pallets ? PEDANE.findLot : 'Richiamo di un lotto'}</h2><p>Chi l’ha ricevuto, cosa resta in cella e il conto del lotto. Sola lettura: non cambia niente nel gestionale.</p></div><button type="button" className="modal-close" onClick={onClose} aria-label={pallets ? 'Chiudi la finestra' : 'Chiudi il richiamo'}><X size={20}/></button></header>
        <div className="recall-body"><LotRecallPanel key={trial ? "prova" : "archivio"} state={state} today={today} trial={trial} onPrint={setJob} visual={pallets}/></div>
        <footer><button type="button" className="button secondary" onClick={onClose}>Indietro</button></footer>
      </section>
    </div>
    {job && <RecallPrint job={job}/>}
  </>;
}
