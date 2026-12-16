"use client";
/**
 * Calendario degli ordini (decisione di Teo dell'11/12/2026: «creami un bel calendario dove si possono vedere gli ordini
 * per quando sono e quando consegneremo»). Mese, settimana ed elenco; pannello del giorno; «Sposta consegna».
 * Nessuna lettura dal server e nessun aggiornamento periodico: tutto si calcola dallo stato della pagina (lib/calendar.ts)
 * e cambia con la rilettura che la pagina fa già. Mese e vista scelti stanno nello stato della pagina, mai nell'indirizzo.
 */
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Circle, CircleCheck, FileCheck, FileClock, Hourglass, Inbox, Search, TriangleAlert, Truck, X, type LucideIcon } from 'lucide-react';
import { addDays, applyAction, type Action, type Order, type State } from '../lib/domain';
import {
  CALENDAR_STATUSES, STATUS_NAMES, calendarDays, dayFullText, dayLongText, dayShortText, deliveryDayOf, monthGrid, monthText, MONTHS, orderEntry,
  rescheduleWarnings, shiftMonth, undated, weekdayIndex, weekOf, type CalendarDay, type CalendarEntry, type CalendarFilters, type CalendarStatus,
} from '../lib/calendar';

export type CalendarMode = 'month' | 'week' | 'list';
/** Giorno di riferimento (mese o settimana visibile) e vista: stato della pagina. */
export type CalendarPick = { anchor: string; mode: CalendarMode };

type Props = {
  state: State; today: string; can: (type: Action['type']) => boolean; disabled: boolean; busy: boolean; trial: boolean;
  error?: string; onClearError?: () => void;
  onAction: (action: Action, message: string) => Promise<boolean>;
  onOpenOrder: (customer: string) => void;
  pick: CalendarPick | null; onPick: (pick: CalendarPick) => void;
};

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const plural = (count: number, one: string, many: string) => `${n(count)} ${count === 1 ? one : many}`;
/** Stati in ordine di urgenza per i chip delle celle. */
const URGENCY: CalendarStatus[] = ['in-ritardo', 'da-preparare', 'in-attesa', 'pronto', 'in-teamsystem', 'documento-emesso', 'partito'];
const WEEK_HEAD = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
const WEEK_HEAD_LONG = ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'];
/** «445 CRT, di cui 40 da produrre · 13 pedane · 2 mezzi»: gli stessi numeri di «Carichi del giorno» (giro 1, punto 8). */
const totalsText = (crt: number, pallets: number, vehicles?: number, toProduce?: number, waiting?: number) => `${n(crt)} CRT${waiting ? ` + ${n(waiting)} CRT in attesa di produzione` : ''}${toProduce ? `, di cui ${n(toProduce)} da produrre` : ''} · ${plural(pallets, 'pedana', 'pedane')}${vehicles ? ` · ${plural(vehicles, 'mezzo', 'mezzi')}` : ''}`;
function weekLabel(days: string[]): string {
  const [a, b] = [days[0], days[6]];
  const m = (d: string) => MONTHS[Number(d.slice(5, 7)) - 1];
  if (a.slice(0, 7) === b.slice(0, 7)) return `${Number(a.slice(8))} – ${Number(b.slice(8))} ${m(b)} ${b.slice(0, 4)}`;
  return `${Number(a.slice(8))} ${m(a)}${a.slice(0, 4) !== b.slice(0, 4) ? ' ' + a.slice(0, 4) : ''} – ${Number(b.slice(8))} ${m(b)} ${b.slice(0, 4)}`;
}
function dayAria(d: CalendarDay): string {
  const parts = [plural(d.deliveries.length, 'consegna', 'consegne'), plural(d.received.length, 'arrivato', 'arrivati'), plural(d.totals.crt, 'cartone', 'cartoni'), plural(d.totals.pallets, 'pedana', 'pedane')];
  return `${dayLongText(d.day)}: ${parts.join(', ')}${d.holiday ? `, ${d.holiday}` : d.sunday ? ', domenica' : ''}`;
}

/** Calendario visivo (15/12/2026): ogni stato ha colore e forma (si legge anche in bianco e nero). */
const STATUS_ICONS: Record<CalendarStatus, LucideIcon> = {
  'da-preparare': Circle, 'in-attesa': Hourglass, pronto: CircleCheck, 'in-teamsystem': FileClock, 'documento-emesso': FileCheck, partito: Truck, 'in-ritardo': TriangleAlert,
};
function StatusIcon({ status }: { status: CalendarStatus }) {
  const Icon = STATUS_ICONS[status];
  return <Icon className={'cal-ico s-' + status} aria-hidden="true"/>;
}
function StatusChip({ status, count }: { status: CalendarStatus; count?: number }) {
  return <span className={'chip cal-chip s-' + status}><StatusIcon status={status}/>{STATUS_NAMES[status]}{count !== undefined && <span className="cal-num-in">{n(count)}</span>}</span>;
}
/** Righe in ordine di urgenza (in ritardo prima, partiti in fondo), poi per cliente. */
const byUrgency = (list: CalendarEntry[]) => [...list].sort((a, b) => URGENCY.indexOf(a.status) - URGENCY.indexOf(b.status) || a.order.customer.localeCompare(b.order.customer, 'it'));
/** Barra a segmenti: un tratto per stato, lungo quanto i suoi ordini. Collaudo del 15/12: la barra è lunga quanto il carico del giorno
 * (consegne / giorno più pieno fra quelli visibili) su un binario grigio, così si vede subito quali giorni sono pieni.
 * Solo disegno: i numeri sono nel testo e nell'aria-label. */
function StatusBar({ counts, load }: { counts: CalendarDay['counts']; load: number }) {
  const parts = URGENCY.filter(s => counts[s] > 0);
  if (!parts.length) return null;
  return <span className="cal-track" aria-hidden="true"><span className="cal-sbar" style={{ '--carico': Math.min(1, Math.max(0.08, load)).toFixed(3) } as CSSProperties}>{parts.map(s => <span key={s} className={'s-' + s} style={{ flexGrow: counts[s] }}/>)}</span></span>;
}

/** Posti usati sui posti dei mezzi con l'ATP valido; accanto i mezzi che quel giorno non partono (giro 1, punto 8). */
function SlotsBar({ totals }: { totals: CalendarDay['totals'] }) {
  const { slotsUsed: used, slotsTotal: total, atpOff, slotsOff, slotsUnassigned } = totals;
  if (!used && !slotsOff && !slotsUnassigned) return null;
  // Giro 2 (punto 9): a parte le pedane su un mezzo che non parte e quelle ancora da assegnare.
  const apart = [slotsOff ? `${plural(slotsOff, 'pedana', 'pedane')} su mezzo non valido` : '', slotsUnassigned ? `${n(slotsUnassigned)} da assegnare` : ''].filter(Boolean).join(' · ');
  const off = atpOff.length || apart ? <span className="cal-atp-off">{[...atpOff.map(v => `${v.name}: ATP ${v.why}`), apart].filter(Boolean).join(' · ')}</span> : null;
  if (!total) return <span className="cal-slots"><span>{n(used)} pedane, nessun mezzo con l’ATP valido</span>{off}</span>;
  const ratio = used / total; const tone = ratio > 1 ? 'stop' : ratio > 0.8 ? 'warn' : '';
  return <span className="cal-slots"><span className={'cal-meter ' + tone} aria-hidden="true"><span style={{ width: `${Math.min(100, Math.round(ratio * 100))}%` }}/></span><span>{n(used)} / {n(total)} posti</span>{off}</span>;
}

/** Una riga d'ordine (pannello del giorno, elenco, senza data). */
function OrderRow({ entry, note, canMove, disabled, onOpen, onMove }: { entry: CalendarEntry; note?: string; canMove: boolean; disabled: boolean; onOpen: () => void; onMove: () => void }) {
  const o = entry.order;
  const moveLabel = deliveryDayOf(o) ? 'Sposta consegna' : 'Metti in un giorno';
  const meta = [totalsText(entry.crt, entry.pallets), entry.vehicleName, o.delivery === 'ritira' ? 'ritira il cliente' : '', note].filter(Boolean).join(' · ');
  return <li className={'cal-row s-' + entry.status}>
    <div className="cal-row-main"><span className="cal-row-name">{o.customer}</span><StatusChip status={entry.status}/></div>
    <p className="cal-row-meta">{meta}</p>
    <div className="cal-row-actions">
      <button type="button" className="button secondary small" onClick={onOpen}>Apri l’ordine</button>
      {canMove && entry.kind === 'consegna' && <button type="button" className="button secondary small" disabled={disabled} onClick={onMove}>{moveLabel}</button>}
    </div>
  </li>;
}

export default function CalendarPanel({ state, today, can, disabled, busy, error, onClearError, onAction, onOpenOrder, pick, onPick }: Props) {
  // Sotto 640 px parte l'elenco (la vista si legge solo nel browser: il calendario non si disegna sul server).
  const [initial] = useState<CalendarPick>(() => ({ anchor: today, mode: typeof window !== 'undefined' && window.matchMedia?.('(max-width: 639px)').matches ? 'list' : 'month' }));
  const { anchor, mode } = pick ?? initial;
  const month = anchor.slice(0, 7);
  const [customer, setCustomer] = useState('');
  const [delivery, setDelivery] = useState<'' | 'noi' | 'ritira'>('');
  const [status, setStatus] = useState<'' | CalendarStatus>('');
  const [gdo, setGdo] = useState(false);
  const filters = useMemo<CalendarFilters>(() => ({ ...(customer.trim() ? { customer } : {}), ...(delivery ? { delivery } : {}), ...(status ? { status } : {}), ...(gdo ? { gdo } : {}) }), [customer, delivery, status, gdo]);
  const grid = useMemo(() => monthGrid(month), [month]);
  const week = useMemo(() => weekOf(anchor), [anchor]);
  const [from, to] = mode === 'week' ? [week[0], week[6]] : mode === 'list' ? [month + '-01', addDays(shiftMonth(month, 1) + '-01', -1)] : [grid[0][0].day, grid.at(-1)![6].day];
  // Al massimo 42 giorni, calcolati solo quando cambiano stato, giorni visibili o filtri.
  const days = useMemo(() => calendarDays(state, from, to, today, filters), [state, from, to, today, filters]);
  const byDay = useMemo(() => new Map(days.map(d => [d.day, d])), [days]);
  const maxLoad = useMemo(() => Math.max(1, ...days.map(d => d.deliveries.length)), [days]);
  const load = (d: CalendarDay) => d.deliveries.length / maxLoad;
  const noDate = useMemo(() => undated(state, filters, today), [state, filters, today]);
  const [undatedOpen, setUndatedOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [focusDay, setFocusDay] = useState(today);
  const [moving, setMoving] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const canMove = can('order.reschedule');
  const selectedDay = selected ? byDay.get(selected) : undefined;
  const firstInMonth = grid.flat().find(d => d.inMonth)!.day;
  const focus = byDay.has(focusDay) ? focusDay : byDay.has(today) ? today : mode === 'week' ? week[0] : firstInMonth;

  const setPick = (next: Partial<CalendarPick>) => onPick({ anchor, mode, ...next });
  const step = (delta: number) => setPick({ anchor: mode === 'week' ? addDays(anchor, 7 * delta) : shiftMonth(month, delta) + '-01' });
  const label = mode === 'week' ? weekLabel(week) : monthText(month);
  const prevLabel = mode === 'week' ? 'Settimana precedente' : 'Mese precedente';
  const nextLabel = mode === 'week' ? 'Settimana successiva' : 'Mese successivo';
  const openDay = (day: string) => { setSelected(day); setFocusDay(day); };
  const startMove = (orderId: string) => { onClearError?.(); setMoving(orderId); };

  function onGridKey(e: KeyboardEvent<HTMLDivElement>) {
    const delta = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<string, number>)[e.key];
    if (!delta) return;
    const next = addDays(focus, delta);
    if (!byDay.has(next)) return;
    e.preventDefault(); setFocusDay(next);
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${next}"]`)?.focus();
  }

  const legend = <ul className="cal-legend" aria-label="Legenda degli stati">{CALENDAR_STATUSES.map(s => <li key={s} className={'s-' + s}><span className={'cal-swatch s-' + s} aria-hidden="true"/><StatusIcon status={s}/>{STATUS_NAMES[s]}</li>)}</ul>;
  const rowProps = (entry: CalendarEntry) => ({ entry, canMove, disabled, onOpen: () => onOpenOrder(entry.order.customer), onMove: () => startMove(entry.order.id) });

  const monthView = () => <div className="cal-month-wrap" key={'m' + month}>
    <div ref={gridRef} className="cal-month" role="grid" aria-label={`Consegne di ${monthText(month).toLowerCase()}`} onKeyDown={onGridKey}>
      <div className="cal-row-head" role="row">{WEEK_HEAD.map((h, i) => <span key={h} role="columnheader" className="cal-head" aria-label={WEEK_HEAD_LONG[i]}>{h}</span>)}</div>
      {grid.map(w => <div key={w[0].day} className={'cal-week-row' + (w[6].day < today && w.every(({ day }) => !byDay.get(day)!.deliveries.length) ? ' past-empty' : '')} role="row">{w.map(({ day, inMonth }) => {
        const d = byDay.get(day)!;
        const quiet = !inMonth || d.sunday || Boolean(d.holiday);
        const weekday = weekdayIndex(day); const past = day < today;
        const rows = byUrgency(d.deliveries); const shown = rows.length > 4 ? 3 : rows.length; const more = rows.length - shown;
        return <div key={day} role="gridcell" aria-selected={selected === day} className={'cal-cell' + (quiet ? ' quiet' : '') + (inMonth ? '' : ' out') + (past ? ' past' : '') + (weekday === 0 || weekday === 6 ? ' weekend' : '') + (day === today ? ' is-today' : '') + (d.late.length ? ' late' : '') + (selected === day ? ' selected' : '')}>
          <button type="button" data-day={day} tabIndex={day === focus ? 0 : -1} aria-label={dayAria(d)} aria-current={day === today ? 'date' : undefined} onClick={() => openDay(day)} onFocus={() => setFocusDay(day)}>
            <span className="cal-top"><span className={'cal-day-num' + (day === today ? ' today' : '')}>{Number(day.slice(8))}</span>{day === today && <span className="cal-today-tag">Oggi</span>}{d.holiday && <span className="cal-holiday">{d.holiday}</span>}{d.late.length > 0 && <span className="cal-late" title={`${n(d.late.length)} in ritardo`}><TriangleAlert aria-hidden="true"/><span>{n(d.late.length)} in ritardo</span></span>}</span>
            <StatusBar counts={d.counts} load={load(d)}/>
            {rows.length > 0 && <span className="cal-count"><span className="cal-count-n">{n(rows.length)}</span><span>{rows.length === 1 ? 'consegna' : 'consegne'}</span></span>}
            {rows.length > 0 && <span className="cal-totals">{totalsText(d.totals.crt, d.totals.pallets, undefined, d.totals.toProduce, d.totals.waitingCrt)}</span>}
            {rows.length > 0 && <span className="cal-names">{rows.slice(0, shown).map((e, i) => <span key={e.order.id + e.kind + i} className={'cal-name s-' + e.status}><StatusIcon status={e.status}/><span>{e.order.customer}</span></span>)}{more > 0 && <span className="cal-more">+{n(more)} {more === 1 ? 'altro' : 'altri'}</span>}</span>}
            {d.totals.slotsUnassigned > 0 && <span className="cal-assign">{n(d.totals.slotsUnassigned)} da assegnare</span>}
            {rows.length > 0 && <span className="cal-compact" aria-hidden="true">{n(rows.length)}</span>}
          </button>
        </div>;
      })}</div>)}
    </div>
    <p className="cal-foot">Arrivati: contati dagli ordini fatti dal giorno della pubblicazione.</p>
  </div>;

  const weekView = () => <div className="cal-week" key={'w' + week[0]}>{week.map(day => {
    const d = byDay.get(day)!; const weekday = weekdayIndex(day);
    return <section key={day} className={'cal-wday' + (d.sunday || d.holiday ? ' quiet' : '') + (day < today ? ' past' : '') + (weekday === 6 ? ' weekend' : '') + (day === today ? ' is-today' : '') + (selected === day ? ' selected' : '')} aria-label={dayAria(d)}>
      <button type="button" className="cal-wday-head" onClick={() => openDay(day)}>
        <span className="cal-wday-name">{WEEK_HEAD[(weekday + 6) % 7]}</span><span className={'cal-day-num' + (day === today ? ' today' : '')}>{Number(day.slice(8))}</span>{day === today && <span className="cal-today-tag">Oggi</span>}{d.holiday && <span className="cal-holiday">{d.holiday}</span>}
        <span className="cal-wday-sum">{d.deliveries.length ? `${plural(d.deliveries.length, 'consegna', 'consegne')} · ${plural(d.totals.pallets, 'pedana', 'pedane')}` : 'Nessuna consegna'}</span>
        <StatusBar counts={d.counts} load={load(d)}/>
      </button>
      {d.late.length > 0 && <span className="cal-late"><TriangleAlert aria-hidden="true"/><span>{n(d.late.length)} in ritardo</span></span>}
      {d.received.length > 0 && <p className="cal-arrivals" title={d.received.map(o => o.customer).join(', ')}><Inbox aria-hidden="true"/>Arrivati {n(d.received.length)}</p>}
      {byUrgency(d.deliveries).map((e, i) => <button type="button" key={e.order.id + e.kind + i} className={'cal-card s-' + e.status} onClick={() => openDay(day)}>
        <span className="cal-card-name"><StatusIcon status={e.status}/><span className="cal-card-cust">{e.order.customer}</span><span className={'cal-card-chip s-' + e.status}>{STATUS_NAMES[e.status]}</span></span>
        <span>{totalsText(e.crt, e.pallets)}</span>
        {(e.vehicleName || e.order.delivery === 'ritira') && <span>{e.vehicleName || 'ritira il cliente'}</span>}
      </button>)}
      {d.deliveries.length > 0 && <SlotsBar totals={d.totals}/>}
    </section>;
  })}</div>;

  const listView = () => { const listDays = days.filter(d => d.deliveries.length > 0); return <div className="cal-list" key={'l' + month}>
    {listDays.length ? listDays.map(d => <section key={d.day} className="cal-list-day panel" aria-label={dayLongText(d.day)}>
      <header className="cal-list-head"><StatusBar counts={d.counts} load={load(d)}/><h3>{dayLongText(d.day)} · {plural(d.deliveries.length, 'consegna', 'consegne')} · {totalsText(d.totals.crt, d.totals.pallets, undefined, d.totals.toProduce, d.totals.waitingCrt)}</h3>{d.holiday && <span className="cal-holiday">{d.holiday}</span>}<SlotsBar totals={d.totals}/></header>
      <ul className="cal-rows">{byUrgency(d.deliveries).map((e, i) => <OrderRow key={e.order.id + e.kind + i} {...rowProps(e)}/>)}</ul>
    </section>) : <p className="cal-empty">Nessuna consegna a {monthText(month).toLowerCase()}{Object.keys(filters).length ? ' con questi filtri' : ''}.</p>}
  </div>; };

  return <div className="cal">

    <div className="cal-toolbar">
    <div className="cal-bar">
      <div className="cal-nav">
        <button type="button" className="icon-button" aria-label={prevLabel} title={prevLabel} onClick={() => step(-1)}><ChevronLeft aria-hidden="true"/></button>
        <h2 className="cal-label" aria-live="polite">{label}</h2>
        <button type="button" className="icon-button" aria-label={nextLabel} title={nextLabel} onClick={() => step(1)}><ChevronRight aria-hidden="true"/></button>
        <button type="button" className="button secondary small" onClick={() => { setPick({ anchor: today }); setFocusDay(today); }}>Oggi</button>
      </div>
      <div className="segmented cal-modes" role="radiogroup" aria-label="Vista del calendario">{([['month', 'Mese'], ['week', 'Settimana'], ['list', 'Elenco']] as const).map(([key, text]) => <label key={key} className={mode === key ? 'active' : ''}><input type="radio" name="cal-mode" checked={mode === key} onChange={() => setPick({ mode: key })}/>{text}</label>)}</div>
    </div>
    <div className="cal-filters">
      <label className="search-field cal-search"><Search aria-hidden="true"/><input type="search" value={customer} placeholder="Cliente" aria-label="Filtra per cliente" onChange={e => setCustomer(e.target.value)}/></label>
      <div className="segmented cal-delivery" role="radiogroup" aria-label="Consegna o ritiro">{([['', 'Tutti'], ['noi', 'Consegna'], ['ritira', 'Ritiro']] as const).map(([key, text]) => <label key={key || 'all'} className={delivery === key ? 'active' : ''}><input type="radio" name="cal-delivery" checked={delivery === key} onChange={() => setDelivery(key)}/>{text}</label>)}</div>
      <label className="cal-status"><span className="sr-only">Stato</span><select value={status} aria-label="Stato" onChange={e => setStatus(e.target.value as '' | CalendarStatus)}><option value="">Tutti gli stati</option>{CALENDAR_STATUSES.map(s => <option key={s} value={s}>{STATUS_NAMES[s]}</option>)}</select></label>
      <label className="check-label cal-gdo"><input type="checkbox" checked={gdo} onChange={e => setGdo(e.target.checked)}/>Solo GDO</label>
    </div>
    {legend}
    </div>

    {noDate.length > 0 && <section className="panel cal-undated">
      <button type="button" className="cal-undated-head" aria-expanded={undatedOpen} onClick={() => setUndatedOpen(v => !v)}><ChevronDown aria-hidden="true" className={undatedOpen ? '' : 'closed'}/>Senza data ({n(noDate.length)})</button>
      {undatedOpen && <ul className="cal-rows">{noDate.map(o => <OrderRow key={o.id} {...rowProps(orderEntry(state, o, today))}/>)}</ul>}
    </section>}

    <div className={'cal-layout mode-' + mode + (selectedDay ? ' with-day' : '')}>
      <div className="cal-main">{mode === 'month' ? monthView() : mode === 'week' ? weekView() : listView()}</div>
      {selectedDay && <aside className="panel cal-daypanel" aria-label={dayLongText(selectedDay.day)}>
        <div className="panel-head"><div><h2>{dayLongText(selectedDay.day)}</h2><p>{selectedDay.holiday ?? (selectedDay.sunday ? 'Domenica' : '')}{(selectedDay.holiday || selectedDay.sunday) && selectedDay.deliveries.length ? ' · ' : ''}{selectedDay.deliveries.length ? totalsText(selectedDay.totals.crt, selectedDay.totals.pallets, selectedDay.totals.vehicles, selectedDay.totals.toProduce, selectedDay.totals.waitingCrt) : ''}</p></div><button type="button" className="icon-button" aria-label="Chiudi il giorno" onClick={() => setSelected(null)}><X aria-hidden="true"/></button></div>
        <div className="panel-body cal-daybody">
          <SlotsBar totals={selectedDay.totals}/>
          <h3>Consegne ({n(selectedDay.deliveries.length)})</h3>
          {selectedDay.deliveries.length ? <ul className="cal-rows">{byUrgency(selectedDay.deliveries).map((e, i) => <OrderRow key={e.order.id + e.kind + i} {...rowProps(e)}/>)}</ul> : <p className="cal-empty">Nessuna consegna.</p>}
          <h3>Arrivati ({n(selectedDay.received.length)})</h3>
          {selectedDay.received.length ? <ul className="cal-rows">{selectedDay.received.map(o => { const e = orderEntry(state, o, today); const when = deliveryDayOf(o); return <OrderRow key={o.id} {...rowProps(e)} note={when ? `consegna ${dayShortText(when).toLowerCase()}` : 'senza data'}/>; })}</ul> : <p className="cal-empty">Nessun ordine arrivato.</p>}
        </div>
      </aside>}
    </div>

    {moving && state.orders.some(o => o.id === moving) && <RescheduleDialog state={state} order={state.orders.find(o => o.id === moving)!} today={today} busy={busy} disabled={disabled} error={error} onAction={onAction} onClose={() => { setMoving(null); onClearError?.(); }}/>}
  </div>;
}

/** Finestra «Sposta consegna»: avvisi dal vivo (lib/calendar.ts), regole del server provate nel browser prima dell'invio, un solo invio. */
function RescheduleDialog({ state, order, today, busy, disabled, error, onAction, onClose }: { state: State; order: Order; today: string; busy: boolean; disabled: boolean; error?: string; onAction: Props['onAction']; onClose: () => void }) {
  const [day, setDay] = useState('');
  const [reason, setReason] = useState('');
  const ref = useRef<HTMLElement>(null);
  const titleId = useId().replace(/:/g, '');
  const current = deliveryDayOf(order);
  // Le stesse regole del server (lib/domain.ts) sullo stato della pagina: il messaggio è quello che darebbe il salvataggio.
  // La prova usa l'azione senza motivo, così non riparte a ogni lettera scritta (il motivo è limitato a 300 caratteri dal campo).
  const problem = useMemo(() => {
    if (!day) return '';
    const check: Action = { type: 'order.reschedule', orderId: order.id, day };
    try { applyAction(state, check, { now: today + 'T11:00:00.000Z', id: () => 'prova-spostamento' }); return ''; } catch (e) { return e instanceof Error ? e.message : 'Operazione non valida.'; }
  }, [state, order.id, day, today]);
  const warnings = useMemo(() => day && !problem ? rescheduleWarnings(state, order.id, day, today) : [], [state, order.id, day, today, problem]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLInputElement>('input[type=date]')?.focus();
    return () => before?.focus();
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || disabled || !day || problem) return;
    const action: Action = { type: 'order.reschedule', orderId: order.id, day, ...(reason.trim() ? { reason: reason.trim() } : {}) };
    if (await onAction(action, `Consegna spostata a ${dayFullText(day)}.`)) onClose();
  }
  return <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <section ref={ref} className="modal cal-modal" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={e => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); onClose(); } }}>
      <header><div><h2 id={titleId}>Sposta consegna – {order.customer}</h2><p>Adesso: {current ? dayFullText(current) : 'senza data'}</p></div><button type="button" className="icon-button" aria-label="Chiudi finestra" disabled={busy} onClick={onClose}><X aria-hidden="true"/></button></header>
      <form onSubmit={e => { void submit(e); }} autoComplete="off">
        <div className="panel-body stack">
          {error && <div role="alert" className="alert-error">{error}</div>}
          <label className="field"><span>Nuovo giorno</span><input type="date" name="day" required min={today} max={addDays(today, 180)} value={day} onChange={e => setDay(e.target.value)}/></label>
          {problem && <div className="notice amber" role="status"><div><p>{problem}</p></div></div>}
          {warnings.length > 0 && <div className="notice amber cal-warnings" role="status"><div>{warnings.map(w => <p key={w}>{w}</p>)}</div></div>}
          <label className="field"><span>Motivo (facoltativo)</span><input type="text" name="reason" maxLength={300} value={reason} onChange={e => setReason(e.target.value)}/></label>
          <p className="cal-modal-help">Cambia la data dell’ordine e il giorno di carico. Lotti, prenotazioni e foglio restano come sono.</p>
        </div>
        <footer><button type="button" className="button secondary" disabled={busy} onClick={onClose}>Indietro</button><button type="submit" className="button primary" disabled={busy || disabled || !day || Boolean(problem)}>{busy ? 'Salvataggio…' : 'Sposta la consegna'}</button></footer>
      </form>
    </section>
  </div>;
}
