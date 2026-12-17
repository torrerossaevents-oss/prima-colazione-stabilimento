/**
 * Foglio di preparazione da stampare (A4 verticale) e cartello ordine da appendere alla pedana (A4 orizzontale).
 * Solo lettura: niente cambia nel gestionale. Le pagine le divide il programma (righe ad altezza fissa), così
 * «pag. x di y» e «R n di N» non dipendono dal browser. Ogni stampa del foglio fa due copie: la COPIA CELLA, che il
 * magazziniere conferma a penna (una riga per lotto con le caselle, flusso di Teo del 14/12/2026), e la COPIA UFFICIO
 * completa. Le righe hanno lo stesso numero R1, R2… nelle due copie e nella «Conferma del carico» (sheetRows).
 */
import { Fragment } from 'react';
import { nextShipmentNumber, orderSheetCode, type Order, type State } from '../lib/domain';
import { code128Svg } from '../lib/barcode128';
import { palletsOn } from '../lib/pallets';
import { CARICO } from '../lib/pallets-load';
import { CELL_DIFF_TITLE, CELL_EXPIRED_TEXT, CELL_FIXED_LINE, CELL_GRID, CELL_LOT_DIGITS, CELL_PALLET_LINE_MM, CELL_ROW_MM, PALLET_KINDS_TEXT, PALLET_WORDS, cellFootMm, cellPallets, cellRowsPerPage, sheetRowLabel, cellDateText, cellDeliveryText, cellRowLayout, orderSheetCodeText, pagesWithBox, toProduceBoxMm, PICK_PART_ONLY_TEXT, PICK_ROWS_LAST_PAGE, PICK_ROWS_PER_PAGE, PICK_TO_PRODUCE_MAX, PICK_TO_PRODUCE_TITLE, toProduceSlots, headExtraLines, PICK_OLDER_PAGE_MM, cellShowArea, cellTotalText, olderPages, pickCartonsText, pickDateText, pickDelivery, pickList, pickResidualText, cellResidualText, pickRowLayout, pickTotalsText, printNameClass, PICK_EXPIRED_TEXT, PICK_ROW_MM, shortOrderId, type OlderLot, type PickList, type PickRow } from '../lib/pick-list';

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const stamp = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso)).replace(', ', ' alle ');
const Box = ({ label }: { label: string }) => <span className="pick-check"><span className="pick-box" aria-hidden="true"/>{label}</span>;

/** Una riga del foglio: cosa entra lo decide `pickRowLayout` (lib/pick-list.ts), provato in npm test. */
function Row({ row, index, total, office }: { row: PickRow; index: number; total: number; office: boolean }) {
  const { qty, code, lot, amount, info, showInfo, notes, titleText, titleLines } = pickRowLayout(row, office);
  return <div className={'pick-row' + (row.expired ? ' expired' : '')} style={{ height: `${PICK_ROW_MM}mm` }}>
    <div className="pick-side">
      <span className="pick-rown"><span className="pick-r">{sheetRowLabel(index)}</span> di {total}</span>
      <Box label="PRESO"/>
      <span className="pick-write">DOVE</span><span className="pick-line full"/>
    </div>
    <div className="pick-main">
      <div className="pick-big">
        <span className="pick-code" style={{ fontSize: `${code.pt}pt` }}>{row.code}</span>
        <span className="pick-lot" style={{ fontSize: `${lot.pt}pt` }}>{row.lot}</span>
        <span className="pick-qty" style={{ fontSize: `${amount.pt}pt` }}>{qty}</span>
      </div>
      {row.expired
        ? <p className="pick-expired">{PICK_EXPIRED_TEXT}</p>
        : <div className="pick-when">
          {row.firstOfArticle && <span className="pick-first">SCADE PRIMA</span>}
          <span className="pick-exp">{row.expiry ? `SCADE IL ${row.expiry}` : 'SENZA SCADENZA'}</span>
        </div>}
      {titleLines > 0 && <p className={'pick-title' + (row.title ? '' : ' none')} style={{ WebkitLineClamp: titleLines }}>{titleText}</p>}
      {showInfo && <p className="pick-info">{info}</p>}
      {notes.map(note => <p key={note} className="pick-info">{note}</p>)}
      <p className="pick-sub">{row.name}</p>
    </div>
    <div className="pick-side right">
      <Box label="CONTROLLO"/>
      <span className="pick-write">SE DIVERSO trovati</span><span className="pick-line full"/>
    </div>
  </div>;
}

/** Consegna o ritiro in grande: «CONSEGNIAMO NOI» con l'indirizzo, «RITIRA IL CLIENTE», o la destinazione di un ordine di prima. */
function Delivery({ order }: { order: Order }) {
  const { mode, address } = pickDelivery(order);
  return <div className="pick-delivery">{mode && <span className="pick-mode">{mode}</span>}{address && <span className="pick-address">{address}</span>}</div>;
}

function Head({ order, list, copy, printedAt, page, pages }: { order: Order; list: PickList; copy: string; printedAt: string; page: number; pages: number }) {
  // Riga in più della testa: «PARTE SOLO QUESTO» (passo 2, solo con «Parte subito») e il residuo delle uscite precedenti.
  // Righe in più della testa, ognuna su una riga sua: «PARTE SOLO QUESTO» (passo 2, solo con «Parte subito») e il residuo.
  const residual = pickResidualText(list);
  return <header className="pick-head">
    <div className="pick-head-top"><span className={'pick-customer' + printNameClass(order.customer)}>{order.customer}</span><span className="pick-exit">USCITA {list.exit.n}</span><span className="pick-copy">{copy}</span></div>
    <Delivery order={order}/>
    {/* Tre righe fisse: lo spazio della testa non dipende dalla lunghezza dei totali. */}
    <div className="pick-head-info">
      <p><span>{pickDateText(order)}</span><span>Ordine {shortOrderId(order.id)}</span><span>pag. {page} di {pages}</span></p>
      <p>{pickTotalsText(list)}</p>
      {/* Codice del foglio (B7) sulla riga corta della stampa: la testa non cresce. */}
      <p><span>Stampato il {stamp(printedAt)}</span><span>{orderSheetCodeText(list)}</span></p>
      {/* Uscita 2 e successive: una riga in più, su una sola riga (con i puntini se è lunga). */}
      {list.partOnly && <p className="pick-residual">{PICK_PART_ONLY_TEXT}</p>}
      {residual && <p className="pick-residual">{residual}</p>}
    </div>
  </header>;
}

function Footer({ list }: { list: PickList }) {
  return <footer className="pick-foot">
    <div className="pick-foot-head"><h2>Controllo finale</h2><p className="pick-foot-line">Differenze: <Box label="NESSUNA"/> <Box label="VEDI RIGHE"/></p></div>
    {/* Tre righe di caselle; «Cartoni contati» può andare a capo senza spostare le altre. */}
    <div className="pick-foot-checks">
      <Box label="Ogni riga spuntata"/>
      <Box label="Lotto letto su ogni pila"/>
      <Box label="Cartello ordine sulla pedana"/>
      <Box label={`Cartoni contati: ${pickCartonsText(list)}`}/>
      <span className="pick-foot-wide"><Box label="Nessun cartone rotto, bagnato o senza etichetta"/></span>
    </div>
    <p className="pick-foot-line">Preparato da<span className="pick-line wide"/>ora<span className="pick-line"/></p>
    <p className="pick-foot-line">Controllato (2a persona) da<span className="pick-line wide"/>ora<span className="pick-line"/></p>
    <p className="pick-rule">IL LOTTO LO DECIDE IL FOGLIO. SE MANCA QUALCOSA: SCRIVI QUANTI NE HAI TROVATI E AVVISA L’UFFICIO.</p>
    <p className="pick-rule">SE IN CELLA TROVI UN LOTTO DELLO STESSO ARTICOLO CHE SCADE PRIMA E NON È SUL FOGLIO, NON PRENDERLO: SCRIVILO E AVVISA L’UFFICIO.</p>
    <p className="pick-small">Sul cartone il codice può essere scritto COD. o Cod., o con \ al posto di /: conta il codice.</p>
  </footer>;
}

/** Riquadro «DA PRODURRE – NON PREPARARE» (B9): la parte dell'ordine senza lotto, che non si prepara. */
function ToProduceBox({ list, heightMm, max, className }: { list: PickList; heightMm: number; max: number; className: string }) {
  const shown = list.toProduce.slice(0, max); const more = list.toProduce.length - shown.length;
  // Lo spazio della pagina è riservato a posti riga interi; il riquadro è alto solo quanto il suo testo.
  return <div className={className} style={{ height: `${Math.min(heightMm, toProduceBoxMm(shown.length + (more > 0 ? 1 : 0)))}mm` }}>
    <p className="produce-title">{PICK_TO_PRODUCE_TITLE}</p>
    {shown.map(x => <p key={x.code} className="produce-line"><span>{x.code}</span> · {x.name}: <span className="nowrap">{n(x.quantity)} {x.unit}</span></p>)}
    {more > 0 && <p className="produce-line">e altri {more} articoli da produrre: vedi la scheda dell’ordine</p>}
  </div>;
}

/** Allegato della copia dell'ufficio: lotti dello stesso articolo che scadono prima di uno assegnato ma non sono sul foglio. */
function OlderTable({ lots }: { lots: OlderLot[] }) {
  return <div className="pick-older">
    <h2>Solo per l’ufficio: lotti che scadono prima ma non sono sul foglio</h2>
    <p className="pick-small">Il magazziniere non li prende. Il motivo dice perché il gestionale non li ha assegnati a questo ordine.</p>
    <table><thead><tr><th>Codice</th><th>Lotto</th><th>Scade il</th><th>Area</th><th>Presenti</th><th>Motivo</th></tr></thead>
      <tbody>{lots.map(l => <tr key={l.productId + l.lot + l.area}><td>{l.code}</td><td>{l.lot}</td><td>{l.expiry}</td><td>{l.area}</td><td>{n(l.quantity)} {l.unit}</td><td>{l.reason}</td></tr>)}</tbody></table>
  </div>;
}

/** Le pagine del foglio di un ordine, per una copia. La copia dell'ufficio ha in più l'elenco dei lotti più vecchi non assegnati. */
export function PickSheet({ state, order, today, printedAt, copy }: { state: State; order: Order; today: string; printedAt: string; copy: 'COPIA UFFICIO' }) {
  const list = pickList(state, order, today);
  // Il riquadro «da produrre» occupa uno o due posti riga in fondo e non si divide fra due pagine.
  const slots = toProduceSlots(Math.min(list.toProduce.length, PICK_TO_PRODUCE_MAX) + (list.toProduce.length > PICK_TO_PRODUCE_MAX ? 1 : 0), PICK_ROW_MM, PICK_ROWS_LAST_PAGE);
  // Con due righe in più nella testa (PARTE SOLO QUESTO e RESIDUO) una riga in meno per pagina: la pagina resta dentro.
  const tall = headExtraLines(list) > 1;
  const pages = pagesWithBox(list.rows.length, slots, PICK_ROWS_PER_PAGE - (tall ? 1 : 0), PICK_ROWS_LAST_PAGE - (tall ? 1 : 0));
  const older = copy === 'COPIA UFFICIO' ? list.olderUnassigned : [];
  const annex = olderPages(older, PICK_OLDER_PAGE_MM - (tall ? 7 : 0));
  const total = pages.length + annex.length;
  return <>{pages.map((rows, p) => <section key={p} className="pick-page" aria-label={`${copy}, pagina ${p + 1} di ${total}`}>
    <Head order={order} list={list} copy={copy} printedAt={printedAt} page={p + 1} pages={total}/>
    <div className="pick-search"><p>CERCA IL LOTTO CHE SCADE PRIMA: È QUELLO SCRITTO SUL FOGLIO. PER OGNI ARTICOLO PRENDI I LOTTI NELL’ORDINE DEL FOGLIO, ANCHE SE SONO IN AREE DIVERSE.</p><p>SE LA SCADENZA SUL CARTONE È DIVERSA, CONTA IL LOTTO: AVVISA L’UFFICIO.</p></div>
    <div className="pick-cols" aria-hidden="true"><span/><span className="pick-big"><span className="pick-code">CODICE</span><span className="pick-lot">LOTTO</span><span className="pick-qty">QUANTITÀ</span></span><span/></div>
    <div className="pick-rows">{rows.map(i => i < list.rows.length ? <Row key={list.rows[i].lotId} row={list.rows[i]} index={i} total={list.rows.length} office={copy === 'COPIA UFFICIO'}/> : i === list.rows.length ? <ToProduceBox key="produce" list={list} heightMm={slots * PICK_ROW_MM} max={PICK_TO_PRODUCE_MAX} className="pick-produce"/> : null)}</div>
    {p === pages.length - 1 && <Footer list={list}/>}
  </section>)}{annex.map((lots, k) => <section key={'older' + k} className="pick-page" aria-label={`${copy}, pagina ${pages.length + k + 1} di ${total}`}>
    <Head order={order} list={list} copy={copy} printedAt={printedAt} page={pages.length + k + 1} pages={total}/>
    <OlderTable lots={lots}/>
  </section>)}</>;
}

/**
 * COPIA CELLA: il foglio che il magazziniere conferma a penna (flusso di Teo del 14/12/2026, passo 4; in cella solo
 * carta). Righe R1, R2… come nella pagina «Conferma del carico»: a sinistra la proposta del gestionale, a destra OK,
 * «SE DIVERSO, SCRIVI» lotto preso e cartoni, e la pedana. In fondo pedane, totali scritti a mano, note e firma.
 * Misure in lib/pick-list.ts (CELL_*), provate da tests/ui/foglio-stampa.mjs. Nessun prezzo.
 */
const g = CELL_GRID;
const CELL_CSS = `
.pick-print .cell-row { grid-template-columns: ${g.r}mm ${g.code}mm ${g.lot}mm ${g.qty}mm ${g.ok}mm ${g.lotTaken}mm ${g.cartonsTaken}mm minmax(0, 1fr); }
.pick-print .cell-row > .cf-write { align-self: stretch; display: flex; align-items: center; justify-content: center; padding: 0 1mm; }
.pick-print .cell-row > .cf-ok { border-left: 0.8mm solid #000; }
.pick-print .cell-row > .cell-cell { padding-left: 1mm; }
.pick-print .cell-expired { grid-column: 4 / -1; margin-left: 1mm; }
.pick-print .cf-r { font-size: 16pt; line-height: 1; text-align: center; }
.pick-print .cf-th-group { display: grid; grid-template-columns: ${g.r + g.code + g.lot + g.qty + g.ok}mm ${g.lotTaken + g.cartonsTaken}mm minmax(0, 1fr); font-size: 10pt; line-height: 1.2; padding-top: 0.5mm; }
.pick-print .cf-th-group > span:nth-child(2) { border: 0.5mm solid #000; border-bottom: 0; text-align: center; }
.pick-print .cell-th { font-size: 9.5pt; line-height: 1.15; align-items: end; }
.pick-print .cell-th > span { padding: 0 1mm; white-space: nowrap; overflow: hidden; }
.pick-print .cell-th > .cf-c { text-align: center; }
.pick-print .cf-digits { display: flex; }
.pick-print .cf-digit { width: 5.4mm; height: 9mm; border: 0.5mm solid #000; border-left-width: 0; }
.pick-print .cf-digit:first-child { border-left-width: 0.5mm; }
.pick-print .cf-box { display: inline-block; width: 100%; height: 9mm; border: 0.5mm solid #000; }
.pick-print .cf-ok .pick-box { width: 8mm; height: 8mm; }
.pick-print .cell-foot { margin-top: 2mm; gap: 1.5mm; overflow: hidden; }
.pick-print .cf-pallets { border: 0.8mm solid #000; padding: 1mm 2mm; }
.pick-print .cf-pallets-title { margin: 0 0 0.5mm; font-size: 12pt; line-height: 1.2; display: flex; flex-wrap: wrap; gap: 0 4mm; }
.pick-print .cf-pallet { display: grid; grid-template-columns: 24mm minmax(0, 1fr) auto 34mm; align-items: center; gap: 3mm; border-top: 0.4mm solid #000; font-size: 13pt; }
.pick-print .cf-pallet-n { display: flex; align-items: flex-end; white-space: nowrap; }
.pick-print .cf-pallet-n .pick-line { min-width: 8mm; margin: 0 0 0 2mm; }
.pick-print .cf-pallet-text { font-size: 11pt; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pick-print .cf-kinds { display: flex; gap: 2.5mm; }
.pick-print .cf-kinds .pick-check { gap: 1mm; font-size: 13pt; }
.pick-print .cf-pallet-rows { display: flex; align-items: flex-end; }
.pick-print .cf-line { margin: 0; font-size: 14pt; display: flex; align-items: center; gap: 2mm; }
.pick-print .cf-line .cf-box { width: 26mm; height: 10mm; margin-right: 6mm; }
.pick-print .cf-line .pick-line { align-self: flex-end; margin-bottom: 1.5mm; }
.pick-print .pick-r { display: block; }
.pick-print .cell-load { display: flex; align-items: center; gap: 4mm; margin-top: 1mm; overflow: hidden; }
.pick-print .cell-load-title { font-size: 20pt; font-weight: 700; line-height: 1.1; white-space: nowrap; }
.pick-print .cell-load-code { flex: none; display: flex; flex-direction: column; align-items: center; font-size: 10pt; line-height: 1.1; }
.pick-print .cell-load-note { font-size: 10.5pt; line-height: 1.2; min-width: 0; }
.pick-print .cf-pallet.load { grid-template-columns: 24mm minmax(0, 1fr) auto 72mm; }
.pick-print .cf-pallet.load .cf-pallet-rows { font-size: 11pt; white-space: nowrap; }
`;
/**
 * Foglio di carico (P6, interruttore delle pedane acceso): sopra la tabella il titolo e il codice del foglio anche in
 * Code128 (la pistola in cella lo legge per iniziare il carico guidato), in fondo «lotto ___ cartoni ___» per pedana.
 * Occupa due righe in più della testa (14 mm): le righe per pagina scendono di uno, la pagina resta dentro.
 * Interruttore spento: la COPIA CELLA è uguale a oggi. Prova: tests/ui/pedane-carico.mjs.
 */
const LOAD_HEAD_LINES = 2;
const LOAD_CODE_MM = 10;

function CellRow({ row, index, showArea }: { row: PickRow; index: number; showArea: boolean }) {
  const l = cellRowLayout(row, showArea);
  return <div className={'cell-row' + (row.expired ? ' expired' : '')} style={{ height: `${CELL_ROW_MM}mm` }}>
    <span className="cf-r">{sheetRowLabel(index)}</span>
    <span className="cell-cell"><span className="cell-big cell-code" style={{ fontSize: `${l.code.pt}pt` }}>{row.code}</span><span className={'cell-small' + (l.codeSubWrap ? ' wrap' : '')} style={{ fontSize: `${l.codeSubPt}pt` }}>{l.codeSub}</span></span>
    <span className="cell-cell"><span className="cell-big cell-lot" style={{ fontSize: `${l.lot.pt}pt` }}>{row.lot}</span><span className={'cell-small' + (l.lotSubWrap ? ' wrap' : '')} style={{ fontSize: `${l.lotSubPt}pt` }}>{l.lotSub}</span></span>
    {row.expired
      ? <span className="cell-expired">{CELL_EXPIRED_TEXT}</span>
      : <>
        <span className="cell-cell"><span className="cell-big cell-qty" style={{ fontSize: `${l.cartonsFit.pt}pt` }}>{l.cartons}</span>{l.cartonsSub && <span className="cell-small">{l.cartonsSub}</span>}</span>
        <span className="cf-write cf-ok"><span className="pick-box" aria-label="OK"/></span>
        <span className="cf-write"><span className="cf-digits" aria-label="lotto preso">{Array.from({ length: CELL_LOT_DIGITS }, (_, k) => <span key={k} className="cf-digit"/>)}</span></span>
        <span className="cf-write"><span className="cf-box" aria-label="cartoni presi"/></span>
        <span className="cf-write"><span className="cf-box" aria-label="pedana"/></span>
      </>}
  </div>;
}

export function CellSheet({ state, order, today, printedAt }: { state: State; order: Order; today: string; printedAt: string }) {
  const list = pickList(state, order, today);
  const pallets = cellPallets(state, order, today);
  const load = palletsOn(state) && /^[0-9A-Z]{4}$/.test(list.sheetCode);
  const { perPage, lastPage } = cellRowsPerPage(headExtraLines(list) + (load ? LOAD_HEAD_LINES : 0), pallets.lines.length);
  // Il riquadro «da produrre» sta sull'ultima pagina (quella del fondo): al massimo i posti riga che ci sono.
  const slots = toProduceSlots(list.toProduce.length, CELL_ROW_MM, lastPage);
  const fit = toProduceBoxMm(list.toProduce.length) <= slots * CELL_ROW_MM ? list.toProduce.length : Math.max(1, Math.floor((slots * CELL_ROW_MM - 11) / 5.4) - 1);
  const pages = pagesWithBox(list.rows.length, slots, perPage, lastPage);
  const showArea = cellShowArea(list);
  const residual = cellResidualText(list);
  return <>{pages.map((rows, p) => <section key={p} className="pick-page cell-page" aria-label={`COPIA CELLA, pagina ${p + 1} di ${pages.length}`}>
    <header className="cell-head">
      <div className="cell-head-top">
        <p className={'cell-customer' + printNameClass(order.customer)}>{order.customer}</p>
        <span className="cell-exit">USCITA {list.exit.n}</span>
        <span className="cell-copy">COPIA CELLA</span>
      </div>
      <p className="cell-delivery">{cellDeliveryText(order)}</p>
      {/* Uscite parziali: dall'uscita 2 una riga corta con quanto è già partito. */}
      {list.partOnly && <p className="cell-residual">{PICK_PART_ONLY_TEXT}</p>}
      {residual && <p className="cell-residual">{residual}</p>}
      <div className="cell-info-line">
        <p className="cell-info"><span>{cellDateText(order)}</span><span>Ordine {shortOrderId(order.id)}</span><span>{orderSheetCodeText(list)}</span><span>Stampato il {stamp(printedAt)}</span>{pages.length > 1 && <span>pag. {p + 1} di {pages.length}</span>}</p>
        <span className="cell-day">Giorno previsto:<span className="pick-line"/></span>
      </div>
      {load && <div className="cell-load" data-testid="foglio-di-carico" style={{ height: `${LOAD_HEAD_LINES * 7 - 1}mm` }}>
        <span className="cell-load-title">{CARICO.title}</span>
        {/* SVG fatto solo di rettangoli da code128Svg (lib/barcode128.ts): il testo non entra nell'SVG. */}
        <span className="cell-load-code"><span dangerouslySetInnerHTML={{ __html: code128Svg(list.sheetCode, { heightMm: LOAD_CODE_MM }) }}/><span>{list.sheetCode}</span></span>
        <span className="cell-load-note">{CARICO.sheetNote}</span>
      </div>}
    </header>
    <p className="cell-fixed">{CELL_FIXED_LINE}</p>
    <div className="cell-table">
      <div className="cf-th-group" aria-hidden="true"><span/><span>{CELL_DIFF_TITLE}</span><span/></div>
      <div className="cell-row cell-th" aria-hidden="true"><span className="cf-c">RIGA</span><span>CODICE</span><span>LOTTO</span><span>CARTONI</span><span className="cf-c">OK</span><span className="cf-c">LOTTO PRESO</span><span className="cf-c">CARTONI</span><span className="cf-c">PEDANA</span></div>
      {rows.map(i => i < list.rows.length ? <CellRow key={list.rows[i].lotId} row={list.rows[i]} index={i} showArea={showArea}/> : i === list.rows.length ? <ToProduceBox key="produce" list={list} heightMm={slots * CELL_ROW_MM} max={fit} className="cell-produce"/> : null)}
    </div>
    {p === pages.length - 1 && <footer className="cell-foot" style={{ height: `${cellFootMm(pallets.lines.length)}mm` }}>
      <p className="cell-total">{cellTotalText(list)}</p>
      <div className="cf-pallets">
        <p className="cf-pallets-title"><span>PEDANE: spunta {PALLET_KINDS_TEXT}</span><span>{pallets.summary}</span>{pallets.more > 0 && <span>altre {pallets.more}: scrivile nelle note</span>}</p>
        {pallets.lines.map((l, k) => <div key={k} className={'cf-pallet' + (load ? ' load' : '')} style={{ height: `${CELL_PALLET_LINE_MM}mm` }}>
          <span className="cf-pallet-n">Pedana{l.n ? ` ${l.n}` : <span className="pick-line"/>}</span>
          <span className="cf-pallet-text">{l.text}</span>
          <span className="cf-kinds">{Object.values(PALLET_WORDS).map(w => <Box key={w} label={w}/>)}</span>
          {load ? <span className="cf-pallet-rows">{CARICO.sheetRow}</span> : <span className="cf-pallet-rows">righe<span className="pick-line"/></span>}
        </div>)}
      </div>
      <p className="cf-line">Pedane in tutto<span className="cf-box"/>Colli in tutto<span className="cf-box"/></p>
      <p className="cell-note">Note:<span className="pick-line wide"/></p>
      <p className="cf-line">Firma del magazziniere<span className="pick-line wide"/>ora<span className="pick-line"/></p>
    </footer>}
  </section>)}</>;
}

/** Cartello da appendere alla pedana: A4 orizzontale, stampato con un pulsante a parte. */
export function OrderSign({ order }: { order: Order }) {
  return <section className="pick-sign" aria-label={`Cartello ordine ${shortOrderId(order.id)}`}>
    <p className="sign-customer">{order.customer}</p>
    {pickDelivery(order).mode && <p className="sign-mode">{pickDelivery(order).mode}</p>}
    {pickDelivery(order).address && <p className="sign-delivery">{pickDelivery(order).address}</p>}
    <p className="sign-id">ORDINE {shortOrderId(order.id)} · USCITA {nextShipmentNumber(order)} · FOGLIO {orderSheetCode(order)}</p>
    <p className="sign-day">{pickDateText(order)}</p>
    <p className="sign-line">PEDANA<span className="pick-line"/>DI<span className="pick-line"/></p>
    <p className="sign-line">CARTONI SU QUESTA PEDANA<span className="pick-line"/></p>
    <p className="sign-line">PRONTO alle<span className="pick-line"/>firma<span className="pick-line wide"/></p>
    <p className="sign-line">CONTROLLATO da<span className="pick-line wide"/></p>
  </section>;
}

/** Quello che va in stampa: i fogli (due copie per ordine) oppure i cartelli. Nascosto sullo schermo. */
export default function PickPrint({ state, orders, kind, today, printedAt }: { state: State; orders: Order[]; kind: 'sheet' | 'sign'; today: string; printedAt: string }) {
  return <div className="pick-print" data-kind={kind}>
    {kind === 'sheet' && <style>{CELL_CSS}</style>}
    {orders.map(o => <Fragment key={o.id}>{kind === 'sheet'
      ? <><CellSheet state={state} order={o} today={today} printedAt={printedAt}/><PickSheet state={state} order={o} today={today} printedAt={printedAt} copy="COPIA UFFICIO"/></>
      : <OrderSign order={o}/>}</Fragment>)}
  </div>;
}
