"use client";
/**
 * Schermata «Carichi» (carichi 9/9, decisioni di Teo del 10 e dell'11/12/2026): schede «Carichi del giorno» e «EPAL dei
 * clienti» (la scheda del richiamo è diventata «Cerca il lotto», tasto fisso in alto a destra di ogni pagina: P8). Il giorno: barra con le frecce, 5 numeri, «Da controllare prima del carico», ordini
 * senza giorno e in ritardo, la banchina con i mezzi disegnati dalla cabina alle porte, le fermate con le pedane, un solo
 * pulsante principale per fermata e lo stato del documento di TeamSystem; menu «Stampa il carico» con i fogli contati.
 * Il piano si cambia in bozza (frecce, «Metti su un altro mezzo», «Metti in questo giorno») e si salva con una sola
 * operazione load.plan. Nessuna richiesta propria e nessun aggiornamento periodico: la schermata cambia con la rilettura
 * che la pagina fa già; un cambio del piano da un'altra postazione si vede con la versione (o al salvataggio, 409).
 */
import { repartoJob, repartoOrderIds, TRUCK_TEXT, truckAria, truckMovedAfterLoad, truckReadsOf } from '../lib/truck-plan';
import { PEDANE } from '../lib/pedane-parole';
import { palletsOn } from '../lib/pallets';
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, MoreHorizontal, Printer, TriangleAlert } from 'lucide-react';
import { activeOrder, addDays, atpStatus, orderSheetCode, vehicleProposal, type Action, type Order, type State } from '../lib/domain';
import { dayLoads, type DayLoads, type Stop, type VehicleLoad } from '../lib/day-loads';
import { loadSheetRows, sheetsCount, stopPallets, type CarichiJob } from '../lib/load-sheet';
import { atpChip } from '../lib/vehicles-view';
import {
  activeIdsOf, addOrders, applyDraft, cassone, checkItems, dayTitle, departedText, draftDirty, draftEntries, draftFromLoads, figureRule, loadsHeading, moveStop, nextStep,
  nothingToSaveText, orderDocLines, orderIdsAt, palletBreakdown, placeText, planChanges, rebaseDraft, setVehicle, stopDoc, stopStatusText, stopTone, type PlanDraft,
} from '../lib/loads-view';
import { printedPlans } from './carichi-print';
import EpalPanel from './epal-panel';
import { LotRecallPanel, RecallPrint, type RecallPrintJob } from './lot-recall';
import PalletFigure from './pallet-figure';

type Props = {
  state: State; today: string; day: string; onDay: (day: string) => void;
  can: (type: Action['type']) => boolean; isAdmin: boolean; disabled: boolean; busy: boolean; trial: boolean; version: number;
  onAction: (action: Action, message: string) => Promise<boolean>;
  onOpen: (type: 'prepare' | 'dispatch' | 'epalrese' | 'epaladjust', id: string) => void;
  onPrint: (job: CarichiJob) => void;
  onTs: (orderIds: string[]) => void;
  onGoOrders: (customer: string) => void;
  onCalendar?: () => void;
  superseded: (orderId: string) => boolean;
  onDirty: (dirty: boolean) => void;
  /** Testata con i numeri della bozza (null = senza bozza: vale quella calcolata dall'archivio). */
  onHeading?: (text: string | null) => void;
  /** Avviso breve della pagina (giro 6: «Niente da salvare» dopo un conflitto). */
  onNotice?: (text: string) => void;
};

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const plural = (count: number, one: string, many: string) => `${n(count)} ${count === 1 ? one : many}`;
const dm = (day: string) => `${day.slice(8)}/${day.slice(5, 7)}`;
const dmy = (day: string) => day.split('-').reverse().join('/');
const CHIP: Record<ReturnType<typeof stopTone>, string> = { blue: 'blue', teal: 'green', amber: 'amber', red: 'red', gray: 'gray' };

/**
 * Bozza tenuta finché la pagina è aperta: cambiando vista la schermata si rimonta, la bozza non si perde. touched: gli ordini
 * su cui hai agito tu (frecce, altro mezzo, «Metti in questo giorno»); dopo un conflitto si salvano solo questi.
 */
type Kept = { day: string; trial: boolean; draft: PlanDraft; base: PlanDraft; version: number; touched: string[] };
let kept: Kept | null = null;

export default function LoadsPanel(props: Props) {
  const { state, today, day, onDay, can, trial, onDirty, onHeading } = props;
  const [tab, setTab] = useState<'giorno' | 'epal' | 'richiamo'>('giorno');
  const [edit, setEdit] = useState<Kept | null>(() => kept && kept.day === day && kept.trial === trial ? kept : null);
  const dirty = Boolean(edit && draftDirty(edit.draft, edit.base));
  useEffect(() => { kept = dirty ? edit : null; onDirty(dirty); }, [dirty, edit, onDirty]);
  // M8 (revisione #89): a interruttore spento la scheda «Richiamo di un lotto» resta come prima (f585c06).
  const on = palletsOn(state);
  const [recallJob, setRecallJob] = useState<RecallPrintJob | null>(null);
  useEffect(() => { if (on && tab === 'richiamo') setTab('giorno'); }, [on, tab]);

  // Stampa del richiamo: il blocco va accanto alle altre stampe (figlio di .app-shell), poi si toglie.
  useEffect(() => {
    if (!recallJob) return;
    const body = document.body; body.classList.add('printing-pick');
    const finish = () => { body.classList.remove('printing-pick'); window.removeEventListener('afterprint', finish); setRecallJob(null); };
    window.addEventListener('afterprint', finish);
    const frame = requestAnimationFrame(() => window.print());
    return () => { cancelAnimationFrame(frame); window.removeEventListener('afterprint', finish); body.classList.remove('printing-pick'); };
  }, [recallJob]);

  function changeDay(next: string) {
    if (!next || next === day) return;
    if (dirty && !confirm('Il piano di carico ha modifiche non salvate. Cambiare giorno e perderle?')) return;
    setEdit(null); onDay(next);
  }

  // P8: a pedane accese «Cerca il lotto» ha un solo ingresso, il tasto fisso in alto a destra (stabilimento-app.tsx).
  const tabs: readonly (readonly ['giorno' | 'epal' | 'richiamo', string])[] = on
    ? [['giorno', 'Carichi del giorno'], ['epal', 'EPAL dei clienti']]
    : [['giorno', 'Carichi del giorno'], ['epal', 'EPAL dei clienti'], ['richiamo', 'Richiamo di un lotto']];
  const shell = typeof document !== 'undefined' ? document.querySelector('.app-shell') : null;
  return <div className="loads">
    <div className="tabs loads-tabs" role="tablist" aria-label="Carichi">
      {tabs.map(([id, name]) => <button key={id} type="button" role="tab" id={'loads-tab-' + id} aria-selected={tab === id} aria-controls="loads-tabpanel" className={'tab' + (tab === id ? ' active' : '')} onClick={() => setTab(id)}>{name}</button>)}
    </div>
    <div id="loads-tabpanel" role="tabpanel" aria-labelledby={'loads-tab-' + tab}>
      {tab === 'giorno' && <LoadsDay {...props} edit={edit} setEdit={setEdit} dirty={dirty} changeDay={changeDay}/>}
      {tab === 'epal' && <EpalPanel state={state} today={today} can={can} disabled={props.disabled} onOpen={props.onOpen}/>}
      {tab === 'richiamo' && !on && <section className="panel loads-recall" aria-labelledby="loads-recall-title"><div className="panel-head"><div><h2 id="loads-recall-title">Richiamo di un lotto</h2><p>Chi l’ha ricevuto, cosa resta in cella e il conto del lotto. Sola lettura: non cambia niente nel gestionale.</p></div></div><div className="panel-body"><LotRecallPanel key={trial ? 'prova' : 'archivio'} state={state} today={today} trial={trial} onPrint={setRecallJob} visual={false}/></div></section>}
    </div>
    {recallJob && shell && createPortal(<RecallPrint job={recallJob}/>, shell)}
  </div>;
}

/** Insieme di id da una chiave «a,b,c» (dipendenza semplice per i calcoli memorizzati). */
const idSet = (key: string) => new Set(key ? key.split(',') : []);

type DayProps = Props & { edit: Kept | null; setEdit: (k: Kept | null) => void; dirty: boolean; changeDay: (day: string) => void };

function LoadsDay({ state, today, day, can, isAdmin, disabled, busy, trial, version, onAction, onOpen, onPrint, onTs, onGoOrders, onCalendar, superseded, onHeading, onNotice, edit, setEdit, dirty, changeDay }: DayProps) {
  const supersededKey = state.orders.filter(o => activeOrder(o) && superseded(o.id)).map(o => o.id).join(',');
  const loads = useMemo(() => dayLoads(state, day, today, { superseded: idSet(supersededKey) }), [state, day, today, supersededKey]);
  const base = useMemo(() => draftFromLoads(loads), [loads]);
  const draft = edit?.draft ?? base;
  const view: DayLoads = useMemo(() => edit && dirty ? dayLoads(applyDraft(state, edit.draft, edit.base), day, today, { superseded: idSet(supersededKey) }) : loads, [edit, dirty, state, day, today, supersededKey, loads]);
  const conflict = Boolean(edit && dirty && version !== edit.version && draftDirty(base, edit.base));
  useEffect(() => { onHeading?.(dirty ? loadsHeading(view, true) : null); }, [dirty, view, onHeading]);
  useEffect(() => () => onHeading?.(null), [onHeading]);
  const editable = can('load.plan') && day >= addDays(today, -1) && day <= addDays(today, 60);
  const [moved, setMoved] = useState<{ key: string; dir: 'prima' | 'dopo'; nonce: number } | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  function update(next: PlanDraft, ids: string[]) { setEdit({ day, trial, draft: next, base: edit?.base ?? base, version: edit?.version ?? version, touched: [...new Set([...(edit?.touched ?? []), ...ids])] }); }
  function move(key: string, dir: 'prima' | 'dopo') { update(moveStop(draft, key, dir), orderIdsAt(draft, key)); setMoved({ key, dir, nonce: Date.now() }); }
  // Dopo lo spostamento il cursore resta sulla freccia usata (o sull'altra, se la fermata è arrivata al bordo).
  useEffect(() => {
    if (!moved) return;
    const card = rootRef.current?.querySelector<HTMLElement>(`[data-stop="${CSS.escape(moved.key)}"]`);
    const btn = card?.querySelector<HTMLButtonElement>(`[data-move="${moved.dir}"]`);
    (btn && !btn.disabled ? btn : card?.querySelector<HTMLButtonElement>('[data-move]:not(:disabled)'))?.focus();
  }, [moved]);
  // Giro 4 (punto 9): cosa ha spostato l'altra postazione dopo che hai cominciato (piano di adesso contro quello di partenza),
  // senza chi è solo scivolato di posizione. Ricontrollo: il piano da salvare è quello di adesso con sopra solo i tuoi spostamenti.
  const byOther = useMemo(() => conflict && edit ? planChanges(edit.base, base) : [], [conflict, edit, base]);
  const rebased = useMemo(() => conflict && edit ? rebaseDraft(edit.base, edit.draft, base, edit.touched) : null, [conflict, edit, base]);
  const vehicleName = (id: string) => (state.vehicles ?? []).find(v => v.id === id)?.name;
  const customerOf = (id: string) => state.orders.find(o => o.id === id)?.customer ?? 'ordine';
  async function save() {
    if (!edit || saving) return;
    // Con il piano cambiato da un'altra postazione si salvano solo i clienti spostati da te: gli altri restano dove li ha messi lei.
    const { entries, clear } = rebased ? draftEntries(rebased.draft, base, state.orders) : draftEntries(edit.draft, edit.base, state.orders);
    // Giro 6: dopo un conflitto può non restare niente di tuo (stesso cambio dell'altra, o cliente rimesso a posto): non si
    // manda niente, nemmeno i numeri di fermata rifatti sulle colonne dell'altra (buchi lasciati da lei), e lo si dice.
    // Giro 7: «coincidono» solo se il piano di adesso tiene davvero i clienti che hai toccato dove li avevi messi tu.
    if ((rebased && !rebased.own.length) || (!entries.length && !clear.length)) {
      // Giro 9: due avvisi, «coincidono» o «li ha già cambiati l'altra postazione» (nothingToSaveText).
      if (rebased) onNotice?.(nothingToSaveText(edit.draft, base, rebased, edit.touched));
      setEdit(null); return;
    }
    setSaving(true);
    const ok = await onAction({ type: 'load.plan', day, entries, ...(clear.length ? { clear } : {}) }, 'Piano di carico salvato');
    setSaving(false);
    if (ok) setEdit(null);
  }
  function discard() { if (!dirty || confirm('Annullare le modifiche al piano di carico?')) setEdit(null); }

  // Giro 4 (punto 9): i piani stampati stanno nello stato (tutti i browser); quelli solo di questo browser valgono ancora.
  const local = typeof localStorage !== 'undefined' ? printedPlans() : {};
  const printed = { ...local, ...Object.fromEntries(Object.entries(state.loadPrints?.plans ?? {}).filter(([k, v]) => !local[k] || v.at > local[k].at)) };
  const checks = checkItems(state, loads, { superseded: idSet(supersededKey), printed });
  const inDraft = new Set(draft.stops.flatMap(s => s.orderIds));
  const inDay = new Set([...loads.vehicles.flatMap(v => v.stops), ...loads.unassigned, ...loads.pickups].flatMap(s => s.orderIds));
  const undated = loads.undated.filter(o => !inDraft.has(o.id));
  const late = loads.late.filter(o => !inDraft.has(o.id) && !inDay.has(o.id));
  const vehicles = view.vehicles;
  // Decisione 1 del capo-squadra: con un solo mezzo attivo con l'ATP valido i clienti vanno già su quel mezzo (lib/day-loads.ts).
  const proposedId = vehicleProposal(state, { delivery: 'noi' }, day).vehicleId;
  const proposed = proposedId ? (state.vehicles ?? []).find(v => v.id === proposedId) : undefined;
  const active = (state.vehicles ?? []).filter(v => v.active);
  const all = [...vehicles.flatMap(v => v.stops), ...view.unassigned, ...view.pickups];
  const t = view.totals;
  const on = palletsOn(state);
  const lastDeparture = all.length && all.every(s => s.status === 'partito') ? state.orders.flatMap(o => o.documents.filter(d => d.load?.day === day)).map(d => d.at).sort().at(-1) : undefined;
  const dayOrderIds = [...new Set(all.flatMap(activeIdsOf))];
  const dayOrdersKey = dayOrderIds.join(',');
  const counts = useMemo(() => { const orderIds = dayOrdersKey ? dayOrdersKey.split(',') : []; return printOpen ? {
    carico: sheetsCount(state, { kind: 'carico', day, withVehicleSheets: true, withPlacards: false }, today),
    cartelli: sheetsCount(state, { kind: 'cartelli', day }, today),
    bolla: orderIds.length ? sheetsCount(state, { kind: 'bolla', day, orderIds }, today) : null,
    elenco: sheetsCount(state, { kind: 'elenco', day }, today),
  } : null; }, [printOpen, state, day, today, dayOrdersKey]);
  const print = (job: CarichiJob) => { setPrintOpen(false); onPrint(job); };
  // Decisione 1 (correzione giro 1): un clic mette tutti i clienti da assegnare sull'unico mezzo attivo con l'ATP valido.
  const assignAll = () => {
    if (!proposedId) return;
    let next = draft; const ids: string[] = [];
    for (const stop of view.unassigned) { ids.push(...orderIdsAt(next, stop.key)); next = setVehicle(next, stop.key, proposedId); }
    update(next, ids);
  };
  const ctx: StopCtx = { state, day, can, isAdmin, disabled, editable: editable && !busy, dirty, onOpen, onPrint: print, onTs, onGoOrders, move, setVehicle: (key, vehicleId) => {
    // Giro 2 (punto 5): un mezzo con l'ATP scaduto o da scrivere non parte: assegnarlo chiede conferma.
    const v = vehicleId ? (state.vehicles ?? []).find(x => x.id === vehicleId) : undefined; const st = v ? atpStatus(v, day) : undefined;
    if (v && (st === 'expired' || st === 'missing') && !window.confirm(`${v.name} non parte: ATP ${st === 'expired' ? 'scaduto' : 'da scrivere'}. Lo metti nel piano lo stesso? La merce non partirà con questo mezzo.`)) return;
    update(setVehicle(draft, key, vehicleId), orderIdsAt(draft, key));
  }, vehicles: active, moved: moved?.key };

  return <div ref={rootRef} className={'loads-day' + (dirty ? ' has-draft' : '')}>
    <section className="panel loads-head" aria-labelledby="loads-day-title">
      <div className="day-head">
        <div><h2 id="loads-day-title">Carichi del giorno</h2><p className="day-date">{dayTitle(day)} {day.slice(0, 4)}{day === today ? ' (oggi)' : day === addDays(today, 1) ? ' (domani)' : ''}</p></div>
        <div className="day-nav">
          <button type="button" className="icon-button" aria-label="Giorno precedente" onClick={() => changeDay(addDays(day, -1))}><ChevronLeft size={18}/></button>
          <label className="day-picker"><CalendarDays size={16} aria-hidden="true"/><span className="sr-only">Scegli il giorno</span><input type="date" value={day} onChange={e => changeDay(e.target.value)}/></label>
          <button type="button" className="icon-button" aria-label="Giorno successivo" onClick={() => changeDay(addDays(day, 1))}><ChevronRight size={18}/></button>
          <button type="button" className={'button small ' + (day === today ? 'secondary' : 'ghost')} aria-pressed={day === today} onClick={() => changeDay(today)}>Oggi</button>
          <button type="button" className={'button small ' + (day === addDays(today, 1) ? 'secondary' : 'ghost')} aria-pressed={day === addDays(today, 1)} onClick={() => changeDay(addDays(today, 1))}>Domani</button>
          {onCalendar && <button type="button" className="button ghost small" onClick={onCalendar}>Vedi nel calendario</button>}
          <details className="row-menu loads-print" open={printOpen} onToggle={e => setPrintOpen((e.currentTarget as HTMLDetailsElement).open)}>
            <summary className="button secondary small" aria-disabled={dirty || undefined} onClick={e => { if (dirty) { e.preventDefault(); } }} title={dirty ? 'Salva il piano prima di stampare' : undefined}><Printer size={15} aria-hidden="true"/>Stampa il carico<ChevronDown size={14} aria-hidden="true"/></summary>
            <div>{counts ? <>
              <button type="button" disabled={!counts.carico.pagine} onClick={() => print({ kind: 'carico', day, withVehicleSheets: true, withPlacards: false })}>Schede di carico e {on ? TRUCK_TEXT.sheets : 'fogli dei mezzi'} · {plural(counts.carico.pagine, 'foglio', 'fogli')}</button>
              <button type="button" disabled={!counts.cartelli.pagine} onClick={() => print({ kind: 'cartelli', day })}>Cartelli delle pedane · {plural(counts.cartelli.pagine, 'foglio A4', 'fogli A4')}</button>
              <button type="button" disabled={!counts.bolla} onClick={() => print({ kind: 'bolla', day, orderIds: dayOrderIds })}>Riepilogo per la bolla · {plural(counts.bolla?.riepiloghi ?? 0, 'cliente', 'clienti')}</button>
              <button type="button" disabled={!counts.elenco.pagine} onClick={() => print({ kind: 'elenco', day })}>Elenco per l’amministrazione · {plural(counts.elenco.pagine, 'foglio', 'fogli')}</button>
              <p className="loads-print-note">Prima di stampare: i fogli che escono, tutti A4.</p>
            </> : null}</div>
          </details>
        </div>
      </div>
      <div className="day-totals loads-totals" role="group" aria-label="Numeri del giorno">
        <div><span>Mezzi</span><b>{n(t.vehicles)}</b><small>in uscita</small></div>
        <div><span>Clienti</span><b>{n(t.customers)}</b>{t.unassigned > 0 && <small>{n(t.unassigned)} da assegnare</small>}</div>
        <div><span>Pedane</span><b>{n(t.pallets)}</b>{t.pallets > 0 && <small>{plural(t.fullPallets, 'intera', 'intere')} · {plural(t.otherPallets, 'altra', 'altre')}</small>}</div>
        <div><span>Cartoni</span><b>{n(t.cartons)}</b>{t.toProduce > 0 && <small>{on ? `${n(t.toProduce)} ancora da produrre` : `di cui ${n(t.toProduce)} da produrre`}</small>}</div>
        <div><span>EPAL da ritirare</span><b>{n(t.epalToCollect)}</b>{t.epalCustomers > 0 && <small>da {plural(t.epalCustomers, 'cliente', 'clienti')}</small>}</div>
      </div>
    </section>

    {checks.length > 0 && <section className="panel loads-checks" aria-labelledby="loads-checks-title">
      <div className="panel-head"><div><h2 id="loads-checks-title">Da controllare prima del carico ({checks.length})</h2></div></div>
      <ul className="queue">{checks.map(c => <li key={c.key} className={'queue-item ' + c.tone}>
        <span className="queue-icon" aria-hidden="true"><TriangleAlert/></span>
        <div className="queue-text"><p>{c.text}</p></div>
        {c.print ? <button type="button" className="button secondary small" disabled={dirty} onClick={() => print({ kind: 'carico', day, ...c.print, withVehicleSheets: Boolean(c.print?.vehicleIds), withPlacards: false })}>Ristampa</button>
          : c.customer ? <button type="button" className="button secondary small" onClick={() => onGoOrders(c.customer!)}>Apri l’ordine</button> : <span/>}
      </li>)}</ul>
    </section>}

    {undated.length > 0 && <OrderList title={`Senza giorno (${undated.length})`} orders={undated} state={state} canPlace={editable} disabled={disabled || busy} onPlace={o => update(addOrders(draft, [o]), [o.id])} onPlaceAll={() => update(addOrders(draft, undated), undated.map(o => o.id))}/>}
    {late.length > 0 && <OrderList title={`In ritardo, non partiti (${late.length})`} orders={late} state={state} canPlace={editable} disabled={disabled || busy} onPlace={o => update(addOrders(draft, [o]), [o.id])} late/>}

    {!(state.vehicles ?? []).length && <div className="notice blue"><CircleAlert size={19} aria-hidden="true"/><div><p>Nessun mezzo salvato. Aggiungi targa, posti pedana e scadenza dell’ATP in Configurazione › Carichi e documenti.</p></div></div>}
    {!all.length ? <div className="empty-state loads-empty"><h3>Nessun carico per {dayTitle(day).split(' ')[0].toLocaleLowerCase('it')} {dm(day)}</h3><p>Qui compaiono gli ordini con questo giorno di carico o questa data consigliata.</p><button type="button" className="button secondary" onClick={() => onGoOrders('')}>Apri gli ordini</button></div>
      : <>
        {lastDeparture && <p className="notice loads-done">Tutti partiti. Ultima partenza alle {new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(lastDeparture))}.</p>}
        {!editable && can('load.plan') && <p className="loads-readonly">Il piano si cambia da ieri ai prossimi 60 giorni: questo giorno si può solo vedere e stampare.</p>}
        <div className="loads-dock" style={{ ['--mezzi' as string]: Math.max(1, vehicles.length) }}>
          {vehicles.map(v => <Truck key={v.vehicle.id} load={v} today={today} ctx={ctx}/>)}
          <div className="loads-side">
            <Column title="Da assegnare" note={proposed ? `Clienti senza mezzo: mettili tutti sul ${proposed.name}, l’unico mezzo attivo con l’ATP valido, oppure scegli il mezzo dal menu «Altro».` : "Clienti senza mezzo: scegli il mezzo dal menu «Altro» (nessun mezzo da proporre: più mezzi attivi con l’ATP valido, o nessuno)."} stops={view.unassigned} ctx={ctx} kind="assegnare"
              action={proposed && editable && can('load.plan') && view.unassigned.length > 0 ? <button type="button" className="button primary small" disabled={disabled || busy} onClick={assignAll}>Metti tutti sul {proposed.name}</button> : undefined}/>
            <Column title="Ritira il cliente" note="Vengono a prendere la merce: non usano i nostri posti." stops={view.pickups} ctx={ctx} kind="ritira"/>
          </div>
        </div>
      </>}

    {(dirty || conflict) && <div className="loads-draftbar" role="region" aria-label="Piano di carico in bozza">
      {conflict && <div className="loads-conflict" role="alert"><p>Un’altra postazione ha cambiato il piano. Le tue modifiche restano qui; «Salva il piano» salva solo i clienti che hai spostato tu.</p>
        {byOther.length > 0 && <ul className="loads-conflict-list">{byOther.slice(0, 8).map(c => <li key={c.orderId}>{customerOf(c.orderId)}: {placeText(c.from, vehicleName)} → {placeText(c.to, vehicleName)}{rebased?.both.includes(c.orderId) ? ' (l’avevi spostato anche tu: resta così)' : ''}</li>)}{byOther.length > 8 && <li>e altri {byOther.length - 8}</li>}</ul>}
      </div>}
      <p className="dirty-note" aria-live="polite">Piano di carico modificato, non ancora salvato.</p>
      <div className="loads-draft-actions">
        {conflict && <button type="button" className="button ghost" disabled={busy || saving} onClick={() => setEdit(null)}>Ricarica il piano</button>}
        <button type="button" className="button secondary" disabled={busy || saving} onClick={discard}>Annulla le modifiche</button>
        <button type="button" className="button primary" disabled={disabled || busy || saving || !editable} onClick={save}>{saving ? 'Salvataggio…' : 'Salva il piano'}</button>
      </div>
    </div>}
  </div>;
}

/** Ordini senza giorno o in ritardo: righe richiudibili con «Metti in questo giorno». */
function OrderList({ title, orders, state, canPlace, disabled, onPlace, onPlaceAll, late = false }: { title: string; orders: Order[]; state: State; canPlace: boolean; disabled: boolean; onPlace: (o: Order) => void; onPlaceAll?: () => void; late?: boolean }) {
  const units = new Map(state.products.map(p => [p.id, p]));
  const lots = new Map(state.lots.map(l => [l.id, l]));
  const crt = (o: Order) => o.lines.reduce((t, l) => { const p = units.get(lots.get(l.lotId)?.productId ?? ''); return t + (p && p.unit !== 'CRT' && p.unitsPerBox > 1 ? Math.floor((l.quantity - l.shipped) / p.unitsPerBox) : l.quantity - l.shipped); }, 0) + (o.toProduce ?? []).reduce((t, x) => t + x.quantity, 0);
  return <details className="panel loads-extra" open>
    <summary className="loads-extra-head"><ChevronDown size={18} aria-hidden="true"/><h2>{title}</h2></summary>
    {canPlace && onPlaceAll && orders.length > 1 && <div className="loads-extra-all"><button type="button" className="button primary small" disabled={disabled} onClick={onPlaceAll}>Metti tutti in questo giorno ({orders.length})</button></div>}
    <ul className="loads-extra-list">{orders.map(o => <li key={o.id}>
      <div><p className="loads-extra-name">{o.customer}</p><p className="loads-extra-meta">{n(crt(o))} CRT · {o.delivery === 'ritira' ? 'ritira il cliente' : 'consegniamo noi'}{late && (o.plan?.day ?? o.date) ? ` · doveva partire il ${dmy((o.plan?.day ?? o.date)!)}` : ''} · ordine {o.id.slice(0, 8).toUpperCase()} · foglio {orderSheetCode(o)}</p></div>
      {canPlace && <button type="button" className="button secondary small" disabled={disabled} onClick={() => onPlace(o)}>Metti in questo giorno</button>}
    </li>)}</ul>
  </details>;
}

type StopCtx = {
  state: State; day: string; can: (type: Action['type']) => boolean; isAdmin: boolean; disabled: boolean; editable: boolean; dirty: boolean;
  onOpen: Props['onOpen']; onPrint: (job: CarichiJob) => void; onTs: (orderIds: string[]) => void; onGoOrders: (customer: string) => void;
  move: (key: string, dir: 'prima' | 'dopo') => void; setVehicle: (key: string, vehicleId: string | undefined) => void;
  vehicles: { id: string; name: string; plate: string }[]; moved?: string;
};

/** Un mezzo: testa scura con il cassone dalla cabina alle porte, poi le fermate in ordine di consegna. */
function Truck({ load, today, ctx }: { load: VehicleLoad; today: string; ctx: StopCtx }) {
  // M8 (revisione #89): a interruttore spento il cassone è quello di f585c06 (2 per fila, niente «camion n.», niente sponda).
  const on = palletsOn(ctx.state);
  const c = cassone(load, on); const atp = atpChip(load.vehicle, ctx.day < today ? today : ctx.day);
  const cols = Math.max(1, c.cols);
  // P10b: a interruttore acceso le ultime 4 cifre delle pedane lette nei numeri del camion (spento: mappa vuota, come P10a).
  const reads = truckReadsOf(ctx.state, load);
  // Collaudo P10b, difetto 1: piano cambiato dopo il carico → nessun numero (reads vuota) e avviso con le pedane già sul camion.
  const moved = on ? truckMovedAfterLoad(ctx.state, load) : [];
  const toPrint = on ? repartoOrderIds(load).length : 0;
  return <section className="loads-truck" aria-label={`${load.vehicle.name} · ${load.vehicle.plate}`}>
    <header className="truck-head">
      {(atpStatus(load.vehicle, ctx.day) === 'expired' || atpStatus(load.vehicle, ctx.day) === 'missing') && <p className="truck-nogo" role="alert">Questo mezzo non parte: ATP {atpStatus(load.vehicle, ctx.day) === 'expired' ? 'scaduto' : 'da scrivere'}</p>}
      <div className="truck-title"><h2 className="truck-name">{load.vehicle.name}</h2><span className="truck-plate">{load.vehicle.plate}</span><span className={'chip ' + atp.tone}>{atp.text}</span>{on && c.plan.lift && <span className="chip gray">{TRUCK_TEXT.lift}</span>}{!load.vehicle.active && <span className="chip gray">disattivato</span>}</div>
      <div className="truck-box">
        <span className="truck-end">{TRUCK_TEXT.cab}</span>
        {on ? <div className={'truck-slots across-' + c.across} role="img" aria-label={truckAria(c.plan, reads)} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 42px))` }}>
          {c.slots.map(s => { const read = reads.get(s.n); return <span key={s.index} className={'truck-slot' + (s.stop ? '' : ' free')} data-n={s.n} data-read={read ? read.slice(-4) : undefined} style={{ gridColumn: s.col + 1, gridRow: s.row + 1, ...(read ? { fontSize: 12, boxShadow: 'inset 0 0 0 2px #000' } : {}) }} title={TRUCK_TEXT.spot(s.n, s.stop, s.customer, read)}>{read ? read.slice(-4) : s.stop ?? ''}</span>; })}
        </div> : <div className="truck-slots" role="img" aria-label={`Cassone dalla cabina alle porte: ${c.slots.map(s => s.stop ? `fermata ${s.stop}` : 'libero').join(', ')}${c.over.length ? `; fuori dal cassone ${c.over.length}` : ''}`} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 42px))` }}>
          {c.slots.map(s => <span key={s.index} className={'truck-slot' + (s.stop ? '' : ' free')} style={{ gridColumn: s.col + 1, gridRow: s.row + 1 }} title={s.customer}>{s.stop ?? ''}</span>)}
        </div>}
        <span className="truck-end">{TRUCK_TEXT.doors}</span>
        {c.over.length > 0 && <div className="truck-over" aria-hidden="true">{c.over.map((o, i) => <span key={i} className="truck-slot over" title={o.customer}>{o.stop}</span>)}</div>}
      </div>
      {moved.length > 0 && <p className="truck-nogo" role="alert" data-testid="camion-piano-cambiato">{TRUCK_TEXT.movedAfterLoad(moved)}</p>}
      {on ? <p className="truck-count">{n(c.used)} {c.used === 1 ? 'pedana' : 'pedane'} su {n(c.total)}{c.outText ? ` · ${c.outText}` : ''}{reads.size ? ` · ${TRUCK_TEXT.sides}` : ''}</p>
        : <p className="truck-count">{n(c.used)} di {plural(c.total, 'posto', 'posti')}{c.over.length ? ` · ${plural(c.over.length, 'pedana', 'pedane')} fuori: non ci stanno` : ''}</p>}
    </header>
    {/* P10b: un solo tasto per il reparto (Fogli di carico in ordine di carico + Foglio del camion), solo a interruttore
        acceso (M8, revisione #89: a spento Carichi è come a f585c06); accanto il «Dopo:». P11: a interruttore acceso, dopo il «Dopo:», il tasto «Segui il carico» apre Magazzino dal vivo (passo 5b). */}
    {toPrint > 0 && <div className="truck-reparto" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 12px', padding: '10px 14px', borderBottom: '1px solid var(--line)' }}>
      <button type="button" className="button secondary small" disabled={ctx.dirty} title={ctx.dirty ? 'Salva il piano prima di stampare' : TRUCK_TEXT.printRepartoHelp} onClick={() => ctx.onPrint(repartoJob(ctx.day, load.vehicle.id))}><Printer size={15} aria-hidden="true"/>{PEDANE.printForFloor}</button>
      <span className="truck-after">{PEDANE.nextText(PEDANE.bringSheets)}</span>
      <a className="button secondary small" href="#magazzino-vivo" data-testid="segui-carico">{PEDANE.follow}</a>
    </div>}
    {load.stops.length ? <ol className="loads-stops">{load.stops.map(s => <StopCard key={s.key} stop={s} peers={load.stops} ctx={ctx} vehicleId={load.vehicle.id}/>)}</ol>
      : <p className="loads-col-empty">Nessuna fermata su questo mezzo.</p>}
  </section>;
}

function Column({ title, note, stops, ctx, kind, action }: { title: string; note: string; stops: Stop[]; ctx: StopCtx; kind: 'assegnare' | 'ritira'; action?: ReactNode }) {
  return <section className={'loads-col loads-col-' + kind} aria-label={title}>
    <header className="loads-col-head"><h2>{title} ({stops.length})</h2><p>{note}</p>{action}</header>
    {stops.length ? <ol className="loads-stops">{stops.map(s => <StopCard key={s.key} stop={s} ctx={ctx}/>)}</ol> : <p className="loads-col-empty">Nessuno.</p>}
  </section>;
}

/** Una fermata: posizione, cliente, pedane disegnate, stato a parole, un solo pulsante principale, frecce e «Altro». */
function StopCard({ stop, peers, ctx, vehicleId }: { stop: Stop; peers?: Stop[]; ctx: StopCtx; vehicleId?: string }) {
  const [open, setOpen] = useState(false);
  const { state, day, can, isAdmin, disabled } = ctx;
  const doc = stopDoc(state, stop); const step = nextStep(state, stop, isAdmin);
  const ids = activeIdsOf(stop); const departed = !ids.length;
  const pallets = stop.groups.flatMap(g => g.plan.pallets); const count = stop.counted ?? stop.pallets;
  const toLoad = stopPallets(stop);
  const breakdown = count === pallets.length ? palletBreakdown(pallets) : '';
  const codes = [...new Set(pallets.flatMap(p => p.layers.map(l => l.code)))];
  const movable = Boolean(vehicleId && peers && ctx.editable && !departed && can('load.plan'));
  const movablePeers = peers?.filter(p => activeIdsOf(p).length) ?? [];
  const at = movablePeers.indexOf(stop);
  const status = stop.status === 'partito' ? departedText(state, stop, day) : stopStatusText(stop);
  const warnings = stop.warnings.filter(w => w.startsWith('TMC') || w.startsWith('NON CARICARE'));
  const close = (e: MouseEvent) => { (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open'); };
  const main = (() => {
    if (!step) return null;
    if (step.kind === 'prepare') return can('order.prepare') ? <button type="button" className="button primary small" disabled={disabled} onClick={() => ctx.onOpen('prepare', step.orderId)}>Conferma il carico</button> : null;
    if (step.kind === 'ts') return <button type="button" className="button primary small" disabled={disabled} onClick={() => ctx.onTs(step.orderIds)}>{doc.kind === 'in-teamsystem' ? 'Salva il numero' : 'Apri la scheda TeamSystem'}</button>;
    if (step.kind === 'wait') return <span className="stop-wait">In attesa del documento</span>;
    if (step.kind === 'dispatch') return can('order.dispatch') ? <button type="button" className="button primary small" disabled={disabled} onClick={() => ctx.onOpen('dispatch', step.orderId)}>Registra la partenza</button> : null;
    return can('epal.return') ? <button type="button" className="button primary small" disabled={disabled} onClick={() => ctx.onOpen('epalrese', step.customerId)}>EPAL rese</button> : null;
  })();
  return <li className={'stop tone-' + (stop.failed ? 'red' : stopTone(stop.status)) + (ctx.moved === stop.key ? ' moved' : '')} data-stop={stop.key}>
    <div className="stop-head">
      <span className="stop-pos" aria-label={stop.index ? `${stop.delivery === 'ritira' ? 'Ritiro' : 'Fermata'} ${stop.index}` : 'Partito: niente da caricare'}>{stop.index || '–'}</span>
      <div className="stop-who">
        <h3 className="stop-name">{stop.customer}</h3>
        <p className="stop-addr">{stop.delivery === 'ritira' ? 'Ritira il cliente' : stop.address ?? 'Indirizzo da scrivere nell’ordine'}{stop.window ? ` · ${stop.window}` : ''}</p>
      </div>
      <p className="stop-count">{plural(count, 'pedana', 'pedane')}</p>
    </div>
    {pallets.length > 0 && <div className="stop-figs" aria-label="Pedane della fermata">{pallets.slice(0, 6).map((p, i) => { const r = figureRule(state, p); return <PalletFigure key={i} pallet={p} perLayer={r.perLayer} layers={r.layers} size="small" label={`Pedana ${i + 1} di ${pallets.length}`} codes={codes}/>; })}{pallets.length > 6 && <span className="stop-more">+{pallets.length - 6}</span>}</div>}
    <p className="stop-meta">{n(stop.cartons)} CRT{breakdown ? ` · ${breakdown}` : ''}{vehicleId && !departed ? ` · si carica per ${stop.loadIndex}°` : ''}{(stop.epal ?? 0) > 0 ? ` · EPAL da ritirare ${n(stop.epal!)}` : ''}</p>
    <p className="stop-state"><span className={'chip ' + CHIP[stopTone(stop.status)]}>{status}</span>{doc.text && doc.kind !== 'partito' && <span className={'chip plain ' + (doc.kind === 'emesso' ? 'green' : doc.kind === 'da-rifare' ? 'amber' : 'blue')}>{doc.text}</span>}</p>
    {warnings.length > 0 && <ul className="stop-warn">{warnings.map(w => <li key={w}>{w}</li>)}</ul>}
    <div className="stop-actions">
      {movable && <span className="stop-arrows">
        <button type="button" className="icon-button" data-move="prima" aria-label="Consegna prima" disabled={at <= 0} onClick={() => ctx.move(stop.key, 'prima')}><ArrowUp size={18}/></button>
        <button type="button" className="icon-button" data-move="dopo" aria-label="Consegna dopo" disabled={at < 0 || at >= movablePeers.length - 1} onClick={() => ctx.move(stop.key, 'dopo')}><ArrowDown size={18}/></button>
      </span>}
      {main}
      <details className="row-menu stop-menu">
        <summary className="button ghost small" aria-label={`Altro per ${stop.customer}`}><MoreHorizontal size={16} aria-hidden="true"/>Altro</summary>
        <div>
          {!departed && <button type="button" disabled={ctx.dirty} title={ctx.dirty ? 'Salva il piano prima di stampare' : undefined} onClick={e => { close(e); ctx.onPrint({ kind: 'carico', day, stopKeys: [stop.key], withVehicleSheets: false, withPlacards: false }); }}>Scheda di carico</button>}
          {!departed && <button type="button" disabled={ctx.dirty || !toLoad.length} onClick={e => { close(e); ctx.onPrint({ kind: 'cartelli', day, stopKeys: [stop.key] }); }}>Cartelli delle pedane ({toLoad.length})</button>}
          {!departed && can('ts.send') && <button type="button" disabled={disabled} onClick={e => { close(e); ctx.onTs(ids); }}>TeamSystem</button>}
          <button type="button" onClick={e => { close(e); ctx.onGoOrders(stop.customer); }}>Apri l’ordine</button>
          {!departed && stop.delivery === 'noi' && ctx.editable && can('load.plan') && <label className="field stop-vehicle"><span>Metti su un altro mezzo</span>
            <select value={vehicleId ?? ''} onChange={e => { ctx.setVehicle(stop.key, e.target.value || undefined); (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open'); }}>
              <option value="">Da assegnare</option>
              {ctx.vehicles.map(v => <option key={v.id} value={v.id}>{v.name} · {v.plate}</option>)}
            </select></label>}
        </div>
      </details>
      <button type="button" className="stock-toggle stop-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <ChevronDown size={17} aria-hidden="true"/> : <ChevronRight size={17} aria-hidden="true"/>}{open ? 'Chiudi' : 'Dettagli'}</button>
    </div>
    {open && <StopOpen stop={stop} ctx={ctx} ids={ids}/>}
  </li>;
}

/** Fermata aperta: pedane grandi con «pedana 2 di 3», righe da caricare e stato del documento di ogni ordine. */
function StopOpen({ stop, ctx, ids }: { stop: Stop; ctx: StopCtx; ids: string[] }) {
  const { state } = ctx;
  const pallets = stopPallets(stop);
  const codes = [...new Set(pallets.flatMap(p => p.layers.map(l => l.code)))];
  const blocks = loadSheetRows(state, stop);
  const lines = orderDocLines(state, stop);
  return <div className="stop-open">
    {pallets.length > 0 && <div className="stop-bigfigs">{pallets.map(p => { const r = figureRule(state, p); return <figure key={p.number} className="stop-bigfig"><figcaption><span className="stop-fig-word">pedana</span><span className="stop-fig-num">{p.number} di {p.count}</span></figcaption><PalletFigure pallet={p} perLayer={r.perLayer} layers={r.layers} label={`Pedana ${p.number} di ${p.count}`} codes={codes}/><span className="stop-fig-cap">{p.kind === 'intera' ? 'intera' : p.kind === 'mista' ? 'mista' : 'a strati'} · {n(p.cartons)} CRT</span></figure>; })}</div>}
    {blocks.map(b => <div key={b.orderId} className="table-wrap stop-rows"><table className="data-table">
      <caption>{b.title.replace('ORDINE', 'Ordine').replace('USCITA', 'uscita').replace('FOGLIO', 'foglio')}</caption>
      <thead><tr><th>Codice</th><th>Lotto</th><th>TMC</th><th className="num">Cartoni</th><th className="num">Pedana</th></tr></thead>
      <tbody>{b.rows.map((r, i) => <tr key={i}><td>{r.code} {r.name}</td><td>{r.toProduce ? 'da produrre' : r.lot}</td><td>{r.tmc || '—'}</td><td className="num">{r.cartonsText}</td><td className="num">{r.pallets || '—'}</td></tr>)}</tbody>
    </table></div>)}
    {lines.length > 0 && <div className="stop-docs"><h4>Documento di TeamSystem</h4><ul>{lines.map(l => <li key={l}>{l}</li>)}</ul>
      {ctx.isAdmin && ctx.can('ts.send') && ids.length > 0 && <button type="button" className="button secondary small" disabled={ctx.disabled} onClick={() => ctx.onTs(ids)}>TeamSystem</button>}</div>}
  </div>;
}
