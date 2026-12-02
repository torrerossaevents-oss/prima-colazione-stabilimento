/**
 * Foglio di preparazione da stampare (A4 verticale) e cartello ordine da appendere alla pedana (A4 orizzontale).
 * Solo lettura: niente cambia nel gestionale. Le pagine le divide il programma (righe ad altezza fissa), così
 * «pag. x di y» e «riga n di N» non dipendono dal browser. Ogni stampa del foglio fa due copie: CELLA e UFFICIO.
 */
import { Fragment } from 'react';
import type { Order, State } from '../lib/domain';
import { fitText, looseText, olderPages, pickDateText, pickDelivery, pickList, pickPages, shortOrderId, type OlderLot, type PickList, type PickRow } from '../lib/pick-list';

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const stamp = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso)).replace(', ', ' alle ');
/** Colonne della riga grande (mm): codice, lotto e quantità stanno sempre su una riga, con il carattere che scende se serve. */
const COL = { code: 42, lot: 42, qty: 37 } as const;
const cartonsText = (list: PickList) => `${n(list.totalCartons)} ${list.totalCartons === 1 ? 'cartone' : 'cartoni'}${list.loose.length ? ` + ${looseText(list.loose)} sciolti` : ''}`;
const Box = ({ label }: { label: string }) => <span className="pick-check"><span className="pick-box" aria-hidden="true"/>{label}</span>;

/**
 * Altezze (mm) dentro la riga di altezza fissa (vedi .pick-row in globals.css: 48,5 mm meno bordo e margini interni).
 * Con poco spazio si toglie prima il titolo, poi «etichette diverse», la nota del lotto più vecchio (la copia dell'ufficio
 * lo elenca comunque) e per ultimo il testo intero di codice e lotto; sul lotto scaduto, che non si prepara, anche l'area
 * prima del testo intero. Mai la nota dell'ufficio sul lotto scaduto e il nome del gestionale.
 */
const ROW_CONTENT_MM = 44.5;
const MM = { big: 12, bigExpired: 9.5, when: 9.5, expired: 15, small: 6.1, title: 7.3 } as const;
/** Larghezza stimata in em: maiuscole e cifre sono più larghe (calibrata sugli esempi, con margine per Arial). */
const emWidth = (text: string) => [...text].reduce((t, c) => t + (/[A-ZÀ-Ý]/.test(c) ? 0.68 : /\d/.test(c) ? 0.6 : /[a-zà-ÿ]/.test(c) ? 0.5 : c === ' ' ? 0.27 : 0.35), 0);
/** Righe stimate di un testo a 14 pt nella colonna centrale (circa 25,5 em per riga; nell'esempio la colonna ne tiene 25,8). */
const smallLines = (text: string) => Math.max(1, Math.ceil(emWidth(text) / 25.5));

function Row({ row, index, total, office }: { row: PickRow; index: number; total: number; office: boolean }) {
  const split = row.unit.trim().toUpperCase() !== 'CRT' && (row.cartons > 0 || row.loose > 0);
  const qty = `${n(row.quantity)} ${row.unit}`.trim();
  // Lotto scaduto: la riga non si prepara, codice, lotto e quantità al massimo a 24 pt per lasciare spazio all'avviso.
  const max = row.expired ? 24 : 30;
  const code = fitText(row.code, COL.code, max); const lot = fitText(row.lot, COL.lot, max); const amount = fitText(qty, COL.qty, max);
  // Area, cartoni e sciolti: la riga che non si taglia (va a capo se serve).
  const info = [row.area ? `Area ${row.area}` : '', split ? `${n(row.cartons)} cartoni${row.loose ? ` + ${n(row.loose)} ${row.unit} sciolti` : ''}` : ''].filter(Boolean).join(' · ');
  // Testo intero di quello che non entra nella colonna (con «…»), su una riga sola.
  const whole = [!code.fits ? row.code : '', !lot.fits ? row.lot : '', !amount.fits ? qty : ''].filter(Boolean).join(' · ');
  const officeNote = row.expired && office ? 'Ufficio: annullare il residuo e reinserire l’ordine.' : '';
  // Testi che si possono togliere, dal primo che si toglie all'ultimo. Sul lotto scaduto (da non preparare) l'area e la
  // nota del lotto più vecchio contano meno del testo intero di codice e lotto.
  const others = row.otherTitles ? `etichette diverse: ${row.otherTitles.join(' / ')}` : '';
  const wholeNote = whole ? `intero: ${whole}` : '';
  // Il testo intero di codice e lotto si toglie per ultimo: senza, la colonna con «…» non dice quale lotto prendere.
  const optional = row.expired ? [others, row.olderNote ?? '', info, wholeNote] : [others, row.olderNote ?? '', wholeNote];
  const height = (texts: string[]) => texts.filter(Boolean).reduce((t, x) => t + smallLines(x) * MM.small, 0);
  const fixed = (row.expired ? MM.bigExpired + MM.expired : MM.big + MM.when) + height(row.expired ? [officeNote] : [info]) + MM.small;
  while (optional.some(Boolean) && fixed + height(optional) > ROW_CONTENT_MM) optional[optional.findIndex(Boolean)] = '';
  const kept = (x: string) => Boolean(x) && optional.includes(x);
  const infoShown = row.expired ? kept(info) : Boolean(info);
  const notes = [wholeNote, officeNote, row.olderNote ?? '', others].filter(x => x === officeNote ? Boolean(x) : kept(x));
  const titleText = row.title ?? (row.uncertainTitles ? `titolo non certo: ${row.uncertainTitles.join(' / ')}` : 'Titolo dell’etichetta non nel catalogo');
  const titleLines = Math.max(0, Math.min(2, Math.floor((ROW_CONTENT_MM - fixed - height(optional)) / MM.title)));
  return <div className={'pick-row' + (row.expired ? ' expired' : '')}>
    <div className="pick-side">
      <span className="pick-rown">riga {index + 1} di {total}</span>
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
        ? <p className="pick-expired">LOTTO SCADUTO: NON PREPARARE, AVVISA L’UFFICIO</p>
        : <div className="pick-when">
          {row.firstOfArticle && <span className="pick-first">SCADE PRIMA</span>}
          <span className="pick-exp">{row.expiry ? `SCADE IL ${row.expiry}` : 'SENZA SCADENZA'}</span>
        </div>}
      {titleLines > 0 && <p className={'pick-title' + (row.title ? '' : ' none')} style={{ WebkitLineClamp: titleLines }}>{titleText}</p>}
      {infoShown && <p className="pick-info">{info}</p>}
      {notes.map(note => <p key={note} className="pick-info">{note}</p>)}
      <p className="pick-sub">{row.name}</p>
    </div>
    <div className="pick-side right">
      <Box label="CONTROLLO"/>
      <span className="pick-write">SE DIVERSO trovati</span><span className="pick-line full"/>
    </div>
  </div>;
}

function Head({ order, list, copy, printedAt, page, pages }: { order: Order; list: PickList; copy: string; printedAt: string; page: number; pages: number }) {
  return <header className="pick-head">
    <div className="pick-head-top"><span className="pick-customer">{order.customer}</span><span className="pick-copy">{copy}</span></div>
    <div className="pick-delivery">{pickDelivery(order)}</div>
    <div className="pick-head-info">
      <span>{pickDateText(order)}</span>
      <span>Ordine {shortOrderId(order.id)}</span>
      <span>{n(list.totalRows)} {list.totalRows === 1 ? 'riga' : 'righe'} · {cartonsText(list)}</span>
      <span>Stampato il {stamp(printedAt)}</span>
      <span>pag. {page} di {pages}</span>
    </div>
  </header>;
}

function Footer({ list }: { list: PickList }) {
  return <footer className="pick-foot">
    <h2>Controllo finale</h2>
    <div className="pick-foot-checks">
      <Box label="Ogni riga spuntata"/>
      <Box label={`Cartoni contati: ${cartonsText(list)}`}/>
      <Box label="Lotto letto su ogni pila"/>
      <Box label="Nessun cartone rotto, bagnato o senza etichetta"/>
      <Box label="Cartello ordine sulla pedana"/>
      <p className="pick-foot-line">Differenze: <Box label="NESSUNA"/> <Box label="VEDI RIGHE"/></p>
    </div>
    <p className="pick-foot-line">Preparato da<span className="pick-line wide"/>ora<span className="pick-line"/></p>
    <p className="pick-foot-line">Controllato (2a persona) da<span className="pick-line wide"/>ora<span className="pick-line"/></p>
    <p className="pick-rule">IL LOTTO LO DECIDE IL FOGLIO. SE MANCA QUALCOSA: SCRIVI QUANTI NE HAI TROVATI E AVVISA L’UFFICIO.</p>
    <p className="pick-rule">SE IN CELLA TROVI UN LOTTO DELLO STESSO ARTICOLO CHE SCADE PRIMA E NON È SUL FOGLIO, NON PRENDERLO: SCRIVILO E AVVISA L’UFFICIO.</p>
    <p className="pick-small">Sul cartone il codice può essere scritto COD. o Cod., o con \ al posto di /: conta il codice.</p>
  </footer>;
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
export function PickSheet({ state, order, today, printedAt, copy }: { state: State; order: Order; today: string; printedAt: string; copy: 'COPIA CELLA' | 'COPIA UFFICIO' }) {
  const list = pickList(state, order, today);
  const pages = pickPages(list.rows.length);
  const older = copy === 'COPIA UFFICIO' ? list.olderUnassigned : [];
  const annex = olderPages(older);
  const total = pages.length + annex.length;
  return <>{pages.map((rows, p) => <section key={p} className="pick-page" aria-label={`${copy}, pagina ${p + 1} di ${total}`}>
    <Head order={order} list={list} copy={copy} printedAt={printedAt} page={p + 1} pages={total}/>
    <div className="pick-search"><p>CERCA IL LOTTO CHE SCADE PRIMA: È QUELLO SCRITTO SUL FOGLIO. PER OGNI ARTICOLO PRENDI I LOTTI NELL’ORDINE DEL FOGLIO, ANCHE SE SONO IN AREE DIVERSE.</p><p>SE LA SCADENZA SUL CARTONE È DIVERSA, CONTA IL LOTTO: AVVISA L’UFFICIO.</p></div>
    <div className="pick-cols" aria-hidden="true"><span/><span className="pick-big"><span className="pick-code">CODICE</span><span className="pick-lot">LOTTO</span><span className="pick-qty">QUANTITÀ</span></span><span/></div>
    <div className="pick-rows">{rows.map(i => <Row key={list.rows[i].lotId} row={list.rows[i]} index={i} total={list.rows.length} office={copy === 'COPIA UFFICIO'}/>)}</div>
    {p === pages.length - 1 && <Footer list={list}/>}
  </section>)}{annex.map((lots, k) => <section key={'older' + k} className="pick-page" aria-label={`${copy}, pagina ${pages.length + k + 1} di ${total}`}>
    <Head order={order} list={list} copy={copy} printedAt={printedAt} page={pages.length + k + 1} pages={total}/>
    <OlderTable lots={lots}/>
  </section>)}</>;
}

/** Cartello da appendere alla pedana: A4 orizzontale, stampato con un pulsante a parte. */
export function OrderSign({ order }: { order: Order }) {
  return <section className="pick-sign" aria-label={`Cartello ordine ${shortOrderId(order.id)}`}>
    <p className="sign-customer">{order.customer}</p>
    <p className="sign-delivery">{pickDelivery(order)}</p>
    <p className="sign-id">ORDINE {shortOrderId(order.id)}</p>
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
    {orders.map(o => <Fragment key={o.id}>{kind === 'sheet'
      ? <><PickSheet state={state} order={o} today={today} printedAt={printedAt} copy="COPIA CELLA"/><PickSheet state={state} order={o} today={today} printedAt={printedAt} copy="COPIA UFFICIO"/></>
      : <OrderSign order={o}/>}</Fragment>)}
  </div>;
}
