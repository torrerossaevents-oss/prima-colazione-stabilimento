"use client";
/**
 * Stampe del carico (carichi 6/9): blocco di stampa .pick-print (figlio diretto di .app-shell, come il foglio di
 * preparazione), nascosto sullo schermo. Pagine A4 da 190 × 277 mm divise da lib/load-sheet.ts con altezze fisse in mm:
 * per ogni mezzo il Foglio del camion e le schede in ordine di carico, poi «da assegnare», poi i ritiri, poi i cartelli
 * (due uguali per foglio); oppure i riepiloghi per la bolla o l'elenco per l'amministrazione. Solo lettura: niente cambia
 * nel gestionale. Testo #000 peso 400; NON CARICARE e ATP SCADUTO in fascia nera con il bordo di riserva.
 */
import { Fragment, type CSSProperties, type ReactNode } from 'react';
import type { State } from '../lib/domain';
import { palletRule } from '../lib/pallet-plan';
import PalletFigure from './pallet-figure';
import {
  ADMIN_MM, BOLLA_MM, CUT_MM, CUT_TEXT, FINAL_MM, FIXED_MM, FROZEN_LINE, HEAD_FIRST_MM, HEAD_NEXT_MM, LOAD_COL, LOAD_FIXED_LINE, ORDER_HEAD_MM, loadNameLines, loadRowMm,
  PLACARD_MM, TABLE_HEAD_MM, TRIAL_MM, TRIAL_TEXT, VSHEET_MM, adminCustomerText, bollaTsText, carichiDocs, dayText, loadRowLayout, ncMm, overMm, ncRowMm, palletCaption, placardMoreText, placardNumberFit, placardCustomerFit, vsheetLoadMm, vsheetLoadText, vsheetEpalMm, adminRowMm,
  type AdminRow, type CarichiDoc, type CarichiJob, type LoadSheet, type Placard, type StopPallet, type VehicleBlock, type VehicleSheet,
} from '../lib/load-sheet';
import type { BollaDraft } from '../lib/bolla';
import { palletsOn } from '../lib/pallets';
import { isReparto, repartoOrderIds, TRUCK_TEXT, truckReadsOf, truckSpots } from '../lib/truck-plan';
import PickPrint from './pick-sheet';
const up = (t: string) => t.toLocaleUpperCase('it');
import { fitText, printNameClass } from '../lib/pick-list';

export type { CarichiJob } from '../lib/load-sheet';
export { jobOrderIds, jobPlans, sheetsCount } from '../lib/load-sheet';

/* ----- Promemoria dei piani stampati (solo nel browser) ----- */

export const PLANS_PRINTED_KEY = 'prima-colazione-piani-stampati';
export type PrintedPlan = { code: string; at: string };
/** Piani dei mezzi mandati in stampa: {'giorno|mezzo': {code, at}}. */
export function printedPlans(): Record<string, PrintedPlan> {
  try {
    const raw = JSON.parse(localStorage.getItem(PLANS_PRINTED_KEY) || '{}');
    if (!raw || typeof raw !== 'object') return {};
    return Object.fromEntries(Object.entries(raw).filter((e): e is [string, PrintedPlan] => { const v = e[1] as PrintedPlan; return Boolean(v) && typeof v.code === 'string' && typeof v.at === 'string'; }));
  } catch { return {}; }
}
/** Salva i piani stampati (ultime 100 voci). Solo promemoria: un errore del browser non ferma la stampa. */
export function rememberPlans(entries: { key: string; code: string; at: string }[]): void {
  if (!entries.length) return;
  const next = { ...printedPlans(), ...Object.fromEntries(entries.map(e => [e.key, { code: e.code, at: e.at }])) };
  const trimmed = Object.fromEntries(Object.entries(next).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, 100));
  try { localStorage.setItem(PLANS_PRINTED_KEY, JSON.stringify(trimmed)); } catch { /* solo promemoria */ }
}

/* ----- Pezzi comuni ----- */

const mm = (v: number): CSSProperties => ({ height: `${v}mm` });
const stamp = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso)).replace(', ', ' alle ');
const nf = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const Box = ({ label }: { label?: string }) => <span className="load-box" role="img" aria-label={label ?? 'casella da spuntare'}/>;
const Line = ({ w, label }: { w?: number; label?: string }) => <span className="load-line" style={w ? { width: `${w}mm` } : { flex: 1 }} aria-label={label}/>;
const Trial = ({ on }: { on: boolean }) => on ? <p className="load-trial" style={mm(TRIAL_MM)}>{TRIAL_TEXT}</p> : null;
const COLS = `${LOAD_COL.preso}mm ${LOAD_COL.pedana}mm ${LOAD_COL.codice}mm ${LOAD_COL.lotto}mm ${LOAD_COL.cartoni}mm ${LOAD_COL.filetto}mm ${LOAD_COL.cartoniPresi}mm ${LOAD_COL.lottoPreso}mm`;

/** Pedana disegnata in stampa (nero pieno), con la base e gli strati dell'articolo. */
function PrintPallet({ state, pallet, label }: { state: State; pallet: StopPallet; label: string }) {
  const products = new Map(state.products.map(p => [p.id, p]));
  const rules = [...new Set(pallet.rows.map(r => r.productId))].map(id => palletRule(products.get(id) ?? {}));
  const perLayer = rules[0]?.perLayer ?? 9; const layers = rules.length ? Math.min(...rules.map(r => r.layers)) : 6;
  return <PalletFigure pallet={pallet} perLayer={perLayer} layers={layers} size="print" mono label={label}/>;
}

/* ----- Scheda di carico ----- */

function LoadPages({ state, sheet, printedAt, trial }: { state: State; sheet: LoadSheet; printedAt: string; trial: boolean }) {
  const pages = sheet.pages; const total = pages.length;
  const stampText = (i: number) => `Stampato il ${stamp(printedAt)} · pag. ${i + 1} di ${total}`;
  return <>{pages.map((page, pi) => <section key={pi} className="pick-page load-page" aria-label={`Scheda di carico ${sheet.customer}, pagina ${pi + 1} di ${total}`}>
    <Trial on={trial}/>
    {page.first
      ? <header className="load-head" style={mm(HEAD_FIRST_MM)}>
        <div className="load-head-top">
          <div className="load-who"><p className={'load-customer' + printNameClass(sheet.customer)}>{sheet.customer}</p><p className="load-kind">SCHEDA DI CARICO{sheet.customerCode ? ` · CLIENTE ${sheet.customerCode}` : ''}</p></div>
          <p className="load-carico">{sheet.cornerText}</p>
        </div>
        <p className="load-delivery">{sheet.deliveryText}</p>
        <p className="load-day">{sheet.dayLine}</p>
        <p className="load-frozen">{FROZEN_LINE}</p>
        {sheet.residualLine && <p className="load-residual">{sheet.residualLine}</p>}
        <p className="load-stamp">{stampText(pi)}</p>
      </header>
      : <header className="load-head next" style={mm(HEAD_NEXT_MM)}>
        <div className="load-head-top"><p className="load-customer next">{sheet.customer}</p><p className="load-carico next">{sheet.cornerText}</p></div>
        <p className="load-stamp">SCHEDA DI CARICO · {stampText(pi)}</p>
      </header>}
    {page.first && <p className="load-fixed" style={mm(FIXED_MM)}>{LOAD_FIXED_LINE}</p>}
    {page.first && sheet.nc.length > 0 && <div className="load-nc" style={mm(ncMm(sheet.nc))}>
      <p className="rev load-nc-band">NON CARICARE</p>
      {sheet.nc.map(line => <p key={line} className="load-nc-row" style={{ minHeight: `${ncRowMm(line)}mm` }}>{line}</p>)}
    </div>}
    {page.first && sheet.overLine && <p className="rev load-over" style={mm(overMm(sheet.overLine))}>{sheet.overLine}</p>}
    {page.items.length > 0 && <div className="load-table-head" style={{ ...mm(TABLE_HEAD_MM), gridTemplateColumns: COLS }} aria-hidden="true">
      <span className="load-th vertical">PRESO</span><span className="load-th vertical">PEDANA</span><span className="load-th">CODICE</span><span className="load-th">LOTTO</span><span className="load-th">CRT</span><span className="load-rule"/>
      <span className="load-th group">SE DIVERSO, SCRIVI<span className="load-th-sub"><span>CRT</span><span>LOTTO</span></span></span>
    </div>}
    {page.items.map(item => {
      const block = sheet.blocks[item.block];
      if (item.kind === 'order') return <p key={`o${item.block}`} className="load-order" style={mm(ORDER_HEAD_MM)}>{item.cont ? 'SEGUE · ' : ''}{block.title}</p>;
      const row = block.rows[item.row]; const fit = loadRowLayout(row);
      return <div key={`r${item.block}-${item.row}`} className={'load-row' + (row.articleStart ? ' article' : '')} style={{ ...mm(loadRowMm(row)), gridTemplateColumns: COLS }}>
        <span className="load-cell load-check">{row.toProduce ? <span className="load-none">—</span> : <Box label={`PRESO ${row.code} lotto ${row.lot}`}/>}</span>
        <span className="load-cell load-pallet">{row.pallets}</span>
        <span className="load-cell load-code"><span className="load-big" style={{ fontSize: `${fit.code.pt}pt` }}>{row.code}</span></span>
        {/* Giro 4 (punto 10): il nome sotto PEDANA e CODICE insieme, fino a 3 righe, mai con i puntini. */}
        <span className={'load-cell load-name-cell load-name lines-' + loadNameLines(row.name)}>{row.name}</span>
        <span className="load-cell load-lot"><span className="load-big" style={{ fontSize: `${fit.lot.pt}pt` }}>{row.toProduce ? 'MANCA' : row.lot}</span></span>
        <span className="load-cell load-tmc load-name">{row.toProduce ? 'DA PRODURRE' : row.tmc ? `TMC ${row.tmc}` : 'senza TMC'}</span>
        <span className="load-cell load-cartons"><span className="load-big" style={{ fontSize: `${fit.cartons.pt}pt` }}>{row.cartonsText}</span></span>
        <span className="load-rule"/>
        <span className="load-cell load-write w1"/>
        <span className="load-cell load-write w2"/>
      </div>;
    })}
    {page.final && <LoadFinal state={state} sheet={sheet}/>}
  </section>)}</>;
}

function LoadFinal({ state, sheet }: { state: State; sheet: LoadSheet }) {
  const shown = sheet.pallets.length > 4 ? sheet.pallets.slice(0, 3) : sheet.pallets;
  const docNumber = sheet.doc.kind === 'FA' ? 'FATT. N.' : 'DDT N.';
  return <footer className="load-final" style={mm(FINAL_MM)}>
    <p className="load-total">{sheet.totalText}</p>
    <div className="load-pallets">
      <div className="load-figures">
        {shown.map(p => <figure key={p.number} className="load-figure"><PrintPallet state={state} pallet={p} label={`Pedana ${p.number} di ${p.count}`}/><figcaption>{palletCaption(p)}</figcaption></figure>)}
        {shown.length < sheet.pallets.length && <p className="load-more">+ {sheet.pallets.length - shown.length} PEDANE: VEDI I CARTELLI</p>}
      </div>
      <p className="load-done">Pedane fatte <Box label="Pedane fatte"/></p>
    </div>
    <div className="load-boxes">
      <div className="load-panel">
        {sheet.doc.emitted
          ? <><p className="load-panel-title">DOCUMENTO</p>{sheet.doc.lines.map(l => <p key={l} className="load-panel-text two">{l}</p>)}</>
          : <><p className="load-panel-title">DOCUMENTO</p><p className="load-panel-text">{sheet.doc.lines[0].replace(/^DOCUMENTO /, '')}</p><p className="load-panel-write">{docNumber}<Line label="numero"/>DEL<Line w={14} label="data"/></p></>}
      </div>
      <div className="load-panel">
        <p className="load-panel-title">MEZZO</p>
        {sheet.vehicleLines.map((l, i) => <p key={l} className={l.startsWith('NON PARTE') ? 'rev load-panel-stop' : i === 1 ? 'load-panel-line' : 'load-panel-text two'}>{l}</p>)}
      </div>
      <div className="load-panel">
        <p className="load-panel-title">EPAL · PREVISTE {sheet.epalExpected}</p>
        <p className="load-panel-write">Caricate <Box label="EPAL caricate"/> Rese <Box label="EPAL rese"/></p>
        {sheet.epalNote && <p className="load-panel-text two">{sheet.epalNote}</p>}
      </div>
    </div>
    <p className="load-sign">PREPARATO DA<Line label="preparato da"/>ORA<Line w={18} label="ora"/>AUTISTA<Line label="autista"/></p>
    <p className="load-sign">CONTROLLATO DA (2ª PERSONA)<Line label="controllato da"/>ORA<Line w={18} label="ora"/>NOTE<Line label="note"/></p>
  </footer>;
}

/* ----- Foglio del camion (P10a: stesso calcolo del cassone a schermo, truckPlan) ----- */

function VehiclePages({ sheet, pages, printedAt, trial, reads, on = true }: { sheet: VehicleSheet; pages: VehicleBlock[][]; printedAt: string; trial: boolean; reads?: ReadonlyMap<number, string>; on?: boolean }) {
  const total = pages.length;
  const plan = sheet.plan; const cols = Math.max(1, plan.rows.length);
  // M8 (revisione #89): a interruttore spento il foglio è il «foglio del mezzo» di f585c06, lettera per lettera.
  const upperName = on ? TRUCK_TEXT.sheetUpper : 'FOGLIO DEL MEZZO';
  const block = (b: VehicleBlock, key: string): ReactNode => {
    if (b.kind === 'cassone' && !on) { const oldCols = Math.max(1, Math.ceil(sheet.slots.length / 2)); return <div key={key} className="vsheet-cassone" style={mm(VSHEET_MM.cassone)}>
      <p className="vsheet-title">CASSONE: CABINA → PORTE{sheet.over.length ? ` · ${sheet.over.length} ${sheet.over.length === 1 ? 'PEDANA' : 'PEDANE'} OLTRE I POSTI (FERMATA ${[...new Set(sheet.over)].join(', ')})` : ''}</p>
      <div className="vsheet-truck">
        <span className="vsheet-end">CABINA</span>
        <div className="vsheet-slots" style={{ gridTemplateColumns: `repeat(${oldCols}, minmax(0, 1fr))` }}>
          {sheet.slots.map((s, i) => <span key={i} className={'vsheet-slot' + (s === null ? ' free' : '')} style={{ gridColumn: Math.floor(i / 2) + 1, gridRow: (i % 2) + 1 }}>{s ?? ''}</span>)}
        </div>
        <span className="vsheet-end">PORTE</span>
      </div>
    </div>; }
    if (b.kind === 'cassone') return <div key={key} className="vsheet-cassone" style={mm(VSHEET_MM.cassone)}>
      <p className="vsheet-title">CASSONE: {up(TRUCK_TEXT.cab)} → {up(TRUCK_TEXT.doors)}{plan.across === 3 ? ' · 3 PEDANE AFFIANCATE' : ''}{plan.lift ? ` · ${TRUCK_TEXT.lift}` : ''}{plan.outText ? ` · ${up(plan.outText)}` : ''}</p>
      <div className="vsheet-truck">
        <span className="vsheet-end">{up(TRUCK_TEXT.cab)}</span>
        <div className={'vsheet-slots across-' + plan.across} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${plan.across}, minmax(0, 1fr))` }}>
          {truckSpots(plan).map(s => { const read = reads?.get(s.n); return <span key={s.n} className={'vsheet-slot' + (s.stop === undefined ? ' free' : '')} data-n={s.n} data-read={read ? read.slice(-4) : undefined} style={{ gridColumn: s.row + 1, gridRow: s.side + 1 }}>{s.stop ?? ''}{read ? <span style={{ fontSize: '9pt', marginLeft: '1.5mm' }}>{read.slice(-4)}</span> : null}</span>; })}
        </div>
        <span className="vsheet-end">{up(TRUCK_TEXT.doors)}</span>
      </div>
    </div>;
    if (b.kind === 'title') return <p key={key} className="vsheet-title section" style={mm(VSHEET_MM.title)}>{b.text}</p>;
    if (b.kind === 'load') { const r = sheet.loadOrder[b.row]; return <p key={key} className="vsheet-row wraps" style={mm(vsheetLoadMm(r))}><span className="vsheet-row-text">{vsheetLoadText(r)}</span><Box label={`caricato ${r.customer}`}/></p>; }
    if (b.kind === 'checks') return <div key={key} style={mm(VSHEET_MM.checks)}>
      <p className="vsheet-title section">PRIMA DI CARICARE</p>
      <p className="vsheet-row"><Box label="Cassone pulito"/><span>Cassone pulito, senza odori</span><Box label="ATP valido"/><span>{sheet.atp.expired ? `${sheet.atp.text}: non caricare surgelati` : `${sheet.atp.text}: valido`}</span></p>
    </div>;
    if (b.kind === 'recount') return <div key={key} className="vsheet-recount" style={mm(VSHEET_MM.recount)}>
      <p className="vsheet-recount-title">PEDANA DA RICONTARE OGGI</p>
      {/* Prima il numero della pedana, che non si taglia mai; il nome del cliente, se è lungo, finisce con «…». */}
      <p className="vsheet-recount-who"><span className="vsheet-recount-pallet">PEDANA {sheet.recount!.number} DI {sheet.recount!.count}</span><span className="vsheet-recount-customer">· {sheet.recount!.customer.toLocaleUpperCase('it')}</span></p>
      <p className="vsheet-row">→ cartoni contati <Box label="cartoni contati"/> (devono essere {sheet.recount!.cartons})</p>
    </div>;
    if (b.kind === 'departure') return <p key={key} className="vsheet-row departure" style={mm(VSHEET_MM.departure)}>ALLA PARTENZA: ora<Line w={18} label="ora"/>firma magazziniere<Line label="firma magazziniere"/>firma autista<Line label="firma autista"/></p>;
    return <div key={key} className="vsheet-epal" style={mm(vsheetEpalMm(b.customers))}>{b.customers.map(c => <p key={c} className="vsheet-row half wraps"><span className="vsheet-row-text">{c.toLocaleUpperCase('it')}</span><Box label={`EPAL ritirate ${c}`}/></p>)}</div>;
  };
  return <>{pages.map((list, pi) => <section key={pi} className="pick-page vsheet-page" aria-label={`${on ? TRUCK_TEXT.sheet : 'Foglio del mezzo'} ${sheet.title}, pagina ${pi + 1} di ${total}`}>
    <Trial on={trial}/>
    {pi === 0
      ? <header className="vsheet-head" style={mm(VSHEET_MM.head)}>
        <p className="vsheet-name">{sheet.title}</p>
        <div className="vsheet-line">
          {sheet.atp.expired ? <p className="rev vsheet-atp">{sheet.atp.text}</p> : <p className="vsheet-atp">{sheet.atp.text.toLocaleUpperCase('it').replace(' FINO ', ' · SCADE ')}</p>}
          <p className="vsheet-day">{dayText(sheet.day)}</p>
        </div>
        <p className="load-stamp">{upperName} · PIANO {sheet.planCode} · Stampato il {stamp(printedAt)} · pag. {pi + 1} di {total}</p>
      </header>
      : <header className="load-head next" style={mm(HEAD_NEXT_MM)}><p className="load-customer next">{sheet.title}</p><p className="load-stamp">{upperName} · PIANO {sheet.planCode} · pag. {pi + 1} di {total}</p></header>}
    {list.map((b, i) => block(b, `${pi}-${i}`))}
  </section>)}</>;
}

/* ----- Cartelli ----- */

function PlacardHalf({ state, p, trial }: { state: State; p: Placard; trial: boolean }) {
  const fit = placardNumberFit(p.numberText); const who = placardCustomerFit(p.customer);
  return <div className="placard" style={mm(trial ? PLACARD_MM - TRIAL_MM / 2 : PLACARD_MM)}>
    <div className="placard-top">
      <p className="placard-customer" style={{ fontSize: `${who.pt}pt`, maxHeight: `${who.lines * 1.05}em` }}>{p.customer}</p>
      <p className="placard-stop">{p.stopText}{p.vehicleText ? <><br/>{p.vehicleText}</> : null}</p>
    </div>
    <p className="placard-word">PEDANA</p>
    <p className="placard-number" style={{ fontSize: `${fit.pt}pt` }}>{p.numberText}</p>
    <div className="placard-body">
      <div className="placard-lines">
        <p className="placard-kind">{p.kindText}</p>
        {p.rows.map(r => <p key={r} className="placard-row">{r}</p>)}
        {p.more > 0 && <p className="placard-row">{placardMoreText(p.more)}</p>}
      </div>
      <PrintPallet state={state} pallet={p.pallet} label={`Pedana ${p.number} di ${p.count}`}/>
    </div>
    <p className="placard-foot">{p.footText}</p>
  </div>;
}

function PlacardPages({ state, placards, trial }: { state: State; placards: Placard[]; trial: boolean }) {
  return <>{placards.map((p, i) => <section key={i} className="pick-page placard-page" aria-label={`Cartello ${p.customer}, pedana ${p.numberText}`}>
    <Trial on={trial}/>
    <PlacardHalf state={state} p={p} trial={trial}/>
    <p className="placard-cut" style={mm(CUT_MM)}>{CUT_TEXT}</p>
    <PlacardHalf state={state} p={p} trial={trial}/>
  </section>)}</>;
}

/* ----- Riepilogo per la bolla ----- */

function BollaPages({ state, draft, pages, printedAt, trial }: { state: State; draft: BollaDraft; pages: number[][]; printedAt: string; trial: boolean }) {
  const total = pages.length; const o = state.orders.find(x => x.id === draft.orderIds[0]);
  const c = draft.customer; const balance = c.known && o?.customerId ? state.epal?.[o.customerId]?.balance ?? 0 : undefined;
  const epal = draft.epalOut ?? draft.pallets;
  const field = (label: string, value: string) => <p className="bolla-field"><span>{label}</span><span>{value}</span></p>;
  const issued = draft.tsState === 'emesso' && o?.ts?.number && o.ts.date ? `${o.ts.number} del ${o.ts.date.split('-').reverse().join('/')}` : '';
  return <>{pages.map((rows, pi) => <section key={pi} className="pick-page bolla-page" aria-label={`Riepilogo per la bolla ${c.name}, pagina ${pi + 1} di ${total}`}>
    <Trial on={trial}/>
    {pi === 0
      ? <header className="bolla-head" style={mm(BOLLA_MM.head)}>
        <p className="bolla-title">RIEPILOGO PER LA BOLLA – NON È UN DDT</p>
        <p>Da copiare in TeamSystem. Il numero lo dà TeamSystem: poi scrivilo nel gestionale.</p>
        <p className="load-stamp">Stampato il {stamp(printedAt)} · rif. {draft.ref} · pag. {pi + 1} di {total}</p>
        <p>{bollaTsText(draft, o)}</p>
        {field('Destinatario', `${c.code ? `${c.code} · ` : ''}${c.name}${c.vatNumber ? ` · P. IVA ${c.vatNumber}` : ''}`)}
        {field('Sede', [c.address, [c.cap, c.city, c.province ? `(${c.province})` : ''].filter(Boolean).join(' ')].filter(Boolean).join(', ') || '—')}
        {field('Destinazione', draft.delivery === 'ritira' ? 'Ritira il cliente' : draft.destination ?? '—')}
        {field('Documento', `${draft.kindName} · Causale ${draft.transportReason} · Trasporto a cura del ${draft.carrier.toLocaleLowerCase('it')}`)}
        {field('Vettore', `${draft.carrier}${draft.vehicleName ? ` – ${draft.vehicleName}` : ''}${draft.plate ? ` · ${draft.plate}` : ''}${draft.driver ? ` · Autista ${draft.driver}` : ''}`)}
        {field('Aspetto', `${draft.pallets} ${draft.pallets === 1 ? 'pedana' : 'pedane'} EPAL filmate · Colli ${nf(draft.pieces)} (cartoni)`)}
        {field('Trasporto', draft.transportDay.split('-').reverse().join('/'))}
        {field('Rif. vs. ordine', draft.customerRef ? `${draft.customerRef.number}${draft.customerRef.date ? ` del ${draft.customerRef.date.split('-').reverse().join('/')}` : ''}` : '—')}
        <p className="bolla-field notes"><span>Annotazioni</span><span>{draft.footNotes}</span></p>
        {draft.warnings.length > 0 && <p className="bolla-warn">Da controllare: {draft.warnings.join(' ')}</p>}
      </header>
      : <header className="load-head next" style={mm(HEAD_NEXT_MM)}><p className="load-customer next">RIEPILOGO PER LA BOLLA – {c.name}</p><p className="load-stamp">NON È UN DDT · rif. {draft.ref} · pag. {pi + 1} di {total}</p></header>}
    {rows.length > 0 && <div className="bolla-row head" style={mm(BOLLA_MM.tableHead)}><span>Codice</span><span>Descrizione</span><span>Lotto</span><span>TMC</span><span className="num">Q.tà</span><span>U.M.</span></div>}
    {rows.map(i => { const r = draft.rows[i]; return <div key={i} className="bolla-row" style={mm(BOLLA_MM.row)}><span>{r.code}</span><span>{r.description}</span><span>{r.lot}</span><span>{r.expiry ? r.expiry.split('-').reverse().join('/') : ''}</span><span className="num">{nf(r.quantity)}</span><span>{r.unit}</span></div>; })}
    {pi === total - 1 && <footer className="bolla-foot" style={mm(BOLLA_MM.foot)}>
      <p>Totale {nf(draft.pieces)} CRT</p>
      <p>EPAL: {draft.epalOut !== undefined ? 'consegnate' : 'previste'} {epal}{balance !== undefined ? ` · saldo del cliente dopo la consegna ${balance + epal}` : ''}</p>
      <p>Pesi: non indicati finché non si correggono i pesi degli articoli.</p>
      <p className="load-sign">{draft.kind === 'FA' ? 'Fattura n.' : 'DDT n.'}{issued ? <span className="bolla-issued">{issued}</span> : <><Line label="numero"/>del<Line label="data"/></>}(scrive l’amministrazione)</p>
    </footer>}
  </section>)}</>;
}

/* ----- Elenco per l'amministrazione ----- */

function AdminPages({ rows, pages, day, printedAt, trial }: { rows: AdminRow[]; pages: number[][]; day: string; printedAt: string; trial: boolean }) {
  const total = pages.length;
  return <>{pages.map((list, pi) => <section key={pi} className="pick-page adminlist-page" aria-label={`Documenti da fare in TeamSystem, pagina ${pi + 1} di ${total}`}>
    <Trial on={trial}/>
    <header className="adminlist-head" style={mm(ADMIN_MM.head)}>
      <p className="bolla-title" style={{ fontSize: `${titleFit(`DOCUMENTI DA FARE IN TEAMSYSTEM – ${dayText(day)}`)}pt` }}>DOCUMENTI DA FARE IN TEAMSYSTEM – {dayText(day)}</p>
      <p className="load-stamp">Stampato il {stamp(printedAt)} · {rows.length} {rows.length === 1 ? 'documento' : 'documenti'} · pag. {pi + 1} di {total}</p>
    </header>
    {(list.length > 0 || !rows.length) && <div className="adminlist-row head" style={mm(ADMIN_MM.tableHead)}>
      <span>Codice TS · Cliente</span><span>Tipo</span><span>Rif. ordine cliente</span><span className="num">Ped.</span><span className="num">CRT</span><span className="num">EPAL</span>
      <span className="adminlist-second">Fermata · Stato in TeamSystem</span><span className="adminlist-write n">N. TeamSystem</span><span className="adminlist-write d">Data</span>
    </div>}
    {!rows.length && <p className="adminlist-empty">Nessun documento da fare per questo giorno.</p>}
    {list.map(i => { const r = rows[i]; const h = adminRowMm(r); return <div key={i} className="adminlist-row" style={{ ...mm(h), gridTemplateRows: `minmax(0, 1fr) ${ADMIN_MM.row / 2}mm` }}>
      <span className="adminlist-customer">{adminCustomerText(r)}</span><span>{r.kind === 'FA' ? 'Fatt. acc.' : 'DDT'}</span><span>{r.customerRef ?? '—'}</span><span className="num">{r.pallets}</span><span className="num">{nf(r.cartons)}</span><span className="num">{r.epal ?? '—'}</span>
      <span className="adminlist-second">{r.stopText} · {r.tsText}</span>
      <span className="adminlist-write n">{r.issued ? r.number : <Line label="numero"/>}</span><span className="adminlist-write d">{r.issued ? r.date : <Line label="data"/>}</span>
    </div>; })}
    {pi === total - 1 && <p className="adminlist-foot" style={mm(ADMIN_MM.foot)}>I numeri non tornano da soli: scrivili a mano nel gestionale («TeamSystem» › «In TeamSystem» › «Registra il numero»).</p>}
  </section>)}</>;
}

/* ----- Blocco di stampa ----- */

const docKey = (d: CarichiDoc, i: number) => `${d.kind}-${i}`;
/** Titolo da 20 pt che scende fino a 16 pt per stare su una riga di 190 mm. */
const titleFit = (text: string) => fitText(text, 188, 20, 16).pt;

/** Quello che va in stampa per un lavoro dei carichi. Nascosto sullo schermo; in prova la riga «MODALITÀ PROVA» su ogni pagina. */
export default function CarichiPrint({ state, job, today, printedAt }: { state: State; job: CarichiJob; today: string; printedAt: string }) {
  const trial = typeof document !== 'undefined' && document.documentElement.dataset.prova === '1';
  const docs = carichiDocs(state, job, today, { trial });
  if (isReparto(job)) return <RepartoPrint state={state} docs={docs} today={today} printedAt={printedAt} trial={trial}/>;
  return <div className="pick-print" data-kind={`carichi-${job.kind}`}>
    {docs.map((d, i) => <Fragment key={docKey(d, i)}>
      {d.kind === 'vehicle' && <VehiclePages sheet={d.sheet} pages={d.pages} printedAt={printedAt} trial={trial} reads={truckReadsOf(state, d.load)} on={palletsOn(state)}/>}
      {d.kind === 'load' && <LoadPages state={state} sheet={d.sheet} printedAt={printedAt} trial={trial}/>}
      {d.kind === 'placards' && <PlacardPages state={state} placards={d.placards} trial={trial}/>}
      {d.kind === 'bolla' && <BollaPages state={state} draft={d.draft} pages={d.pages} printedAt={printedAt} trial={trial}/>}
      {d.kind === 'elenco' && <AdminPages rows={d.rows} pages={d.pages} day={job.day} printedAt={printedAt} trial={trial}/>}
    </Fragment>)}
  </div>;
}

/**
 * «Stampa per il reparto» (P10b, 17/12/2026): per il camion, il Foglio di carico di ogni ordine ancora da caricare, in
 * ordine di carico (prima l'ultima consegna), poi il Foglio del camion, in un'unica stampa. Il Foglio di carico è
 * quello di pick-sheet.tsx così com'è (COPIA CELLA e COPIA UFFICIO); vale anche a interruttore spento. Le pedane
 * lette compaiono nel Foglio del camion solo a interruttore acceso (truckReadsOf).
 */
function RepartoPrint({ state, docs, today, printedAt, trial }: { state: State; docs: CarichiDoc[]; today: string; printedAt: string; trial: boolean }) {
  const vehicles = docs.filter((d): d is Extract<CarichiDoc, { kind: 'vehicle' }> => d.kind === 'vehicle');
  const byId = new Map(state.orders.map(o => [o.id, o]));
  return <div className="pick-print" data-kind="carichi-reparto">
    {vehicles.map(d => <Fragment key={d.load.vehicle.id}>
      <PickPrint state={state} orders={repartoOrderIds(d.load).map(id => byId.get(id)).filter((o): o is State['orders'][number] => Boolean(o))} kind="sheet" today={today} printedAt={printedAt}/>
      <VehiclePages sheet={d.sheet} pages={d.pages} printedAt={printedAt} trial={trial} reads={truckReadsOf(state, d.load)}/>
    </Fragment>)}
  </div>;
}
