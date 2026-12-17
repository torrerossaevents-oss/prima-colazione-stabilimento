"use client";
/**
 * Finestra «Conferma del carico – Uscita n» (flusso di Teo del 14/12/2026, passo 5; progetto v4, pezzo F3). Il magazziniere
 * riporta il foglio firmato e l'ufficio lo copia qui, riga per riga, R1, R2… nello stesso ordine del foglio (sheetRows).
 * Due strade: «Tutto come da foglio» (un clic, un salvataggio) oppure «Ci sono differenze», con le righe del foglio da
 * cambiare solo dove la carta dice altro: cartoni presi, lotto diverso, «parte al prossimo giro», «non si legge», cartoni
 * in più con «cliente d'accordo», cartone rotto con «il cliente lo vuole dopo?». La bozza vive nella pagina (resta dopo un
 * conflitto di salvataggio, 409) e nel browser (ripresa dopo una ricarica se l'ordine è lo stesso, collaudo A+B); l'azione
 * la costruisce lib/load-confirm.ts e le regole le controlla il dominio.
 * Il laboratorio non vede lotto diverso, cartoni in più, «il cliente non vuole il resto» e la domanda sul cartone rotto:
 * il server li rifiuta comunque (permissions.ts, canRecordAction).
 * Il «Codice del foglio» (B7, R6) passa da checkSheetCode: un foglio vecchio spegne il salvataggio e offre «Ristampa».
 * Pedane e mezzo (F5): sotto le righe, la proposta delle pedane e il mezzo proposto, già scelti (LoadPallets); le somme
 * sbagliate o il mezzo mancante spengono il salvataggio, con il messaggio.
 */
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { ClipboardCheck, PenLine, Printer, Repeat2, Truck, CircleHelp, X } from 'lucide-react';
import { openOrderLines, orderSheetCode, PREPARED_REASON_NAMES, SHEET_REPRINT_TEXT, stockIndex, toProduceShown, type Lot, type OpenBroken, type Order, type PreparedReason, type Product, type State } from '../lib/domain';
import { sheetRows } from '../lib/pick-list';
import { allOpenLines, browserDraftStorage, brokenScrapReason, buildConfirm, buildLoad, clearStoredDraft, draftIsEmpty, emptyDraft, fillDraft, readStoredDraft, storeDraft, loadedOf, lotChoices, noteSaysBroken, otherRowsTaken, rowBroken, sheetStatus, type ConfirmDraft, type ConfirmProblem, type LoadDraft, type RowDraft } from '../lib/load-confirm';
import { LoadPallets } from './load-confirm-pallets';
import { AMOUNT_NOTE, exitAmountView } from '../lib/order-amount-view';
import { CARICO, confirmPrefill, prefillDraft } from '../lib/pallets-load';

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
/** Motivi che si scelgono nella finestra (la correzione di una partenza è a parte, in fondo). */
const REASONS: PreparedReason[] = ['mancano', 'mezzo', 'cliente', 'altro', 'dopo', 'correzione'];
const timeText = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso)).replace(', ', ' alle ');
const dayText = (iso: string) => iso ? iso.split('-').reverse().join('/') : 'senza scadenza';
const int = (text: string) => { const t = text.trim(); return /^\d{1,6}$/.test(t) ? Number(t) : NaN; };

type Props = {
  order: Order; state: State; today: string; admin: boolean; exitN: number;
  lot: (id: string) => Lot | undefined; product: (id: string) => Product | undefined;
  diff: boolean; onDiff: () => void;
  draft: ConfirmDraft; setDraft: Dispatch<SetStateAction<ConfirmDraft>>;
  onAll: (sheet: string | undefined, load: NonNullable<ReturnType<typeof buildLoad>['load']>) => void;
  onSheet: (lines: { lotId: string; quantity: number; reason?: PreparedReason }[], sheet: string, load: NonNullable<ReturnType<typeof buildLoad>['load']>) => void;
  /** «Non si legge» / «Segna da chiarire»: order.unclear con la riga del foglio. */
  onUnclear: (note: string, row?: number) => void;
  onReprint: () => void;
  busy: boolean;
};

export function PrepareForm({ order, state, today, admin, exitN, lot, product, diff, onDiff, draft, setDraft, onAll, onSheet, onUnclear, onReprint, busy }: Props) {
  const open = openOrderLines(order);
  // Righe aperte all'apertura della finestra: se cambiano (per esempio dopo un conflitto di salvataggio), si avvisa.
  const signature = open.map(l => `${l.lotId}:${l.quantity - l.shipped}`).join('|');
  const [startSignature] = useState(signature);
  const changed = signature !== startSignature;
  // Bozza nel browser (collaudo A+B, F3): ripresa dopo una ricarica se l'ordine è lo stesso; salvata a ogni modifica.
  const draftSig = orderSheetCode(order);
  const [resumed, setResumed] = useState(() => draftIsEmpty(draft) ? readStoredDraft(browserDraftStorage(), order.id, draftSig, Date.now()) : undefined);
  useEffect(() => { if (resumed) { setDraft(resumed.draft); if (resumed.diff) onDiff(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { storeDraft(browserDraftStorage(), order.id, draftSig, draft, diff, Date.now()); }, [draft, diff, order.id, draftSig]);
  const restart = () => { clearStoredDraft(browserDraftStorage(), order.id); setResumed(undefined); setDraft(diff ? fillDraft(emptyDraft(), order) : emptyDraft()); };
  const resumedNotice = resumed ? <div className="notice" role="status"><div><p>Bozza ripresa: quello che avevi scritto l’ultima volta per questo foglio è tornato. Controllalo con il foglio.</p><div className="page-actions"><button type="button" className="button secondary small" onClick={restart}>Ricomincia da capo</button></div></div></div> : null;
  // Righe del foglio con il loro numero; una riga aperta che il foglio non ha (non dovrebbe succedere) va in fondo.
  const sheet = sheetRows(state, order, today);
  const rowNo = new Map(sheet.map(r => [r.lotId, r.r]));
  const rowIds = [...sheet.map(r => r.lotId).filter(id => open.some(l => l.lotId === id)), ...open.map(l => l.lotId).filter(id => !rowNo.has(id))];
  const rowLabel = (lotId: string) => rowNo.get(lotId) ?? 'Riga senza numero';
  const label = (lotId: string) => { const l = lot(lotId); const p = product(l?.productId ?? ''); return { code: p?.code ?? '—', name: p?.name ?? 'Articolo non disponibile', lot: l?.code ?? '—', expiry: dayText(l?.expiry ?? ''), unit: p?.unit ?? '' }; };
  const residual = (lotId: string) => { const l = open.find(x => x.lotId === lotId); return l ? l.quantity - l.shipped : 0; };
  // Codice del foglio (B7, R6).
  const status = sheetStatus(order, draft.sheet);
  const check = status.check;
  const reprint = status.blocked === 'reprint';
  const ready = !status.blocked;
  const sheetCode = draft.sheet.trim().toUpperCase();
  const setSheet = (value: string) => setDraft(d => ({ ...d, sheet: value.toUpperCase() }));
  // «Arrivata dopo la stampa»: quantità del foglio, il resto fuori dal pronto con il motivo 'dopo'.
  const sheetLines = check?.status === 'after' ? open.map(l => { const r = l.quantity - l.shipped; const q = Math.min(r, check.sheet.find(x => x.lotId === l.lotId)?.quantity ?? 0); return { lotId: l.lotId, quantity: q, ...(q < r ? { reason: 'dopo' as const } : {}) }; }) : [];
  const toProduce = (order.toProduce ?? []).map(x => { const s = toProduceShown(order, x, product(x.productId)); return `${s.code ?? 'articolo'} ${n(x.quantity)} ${s.unit ?? ''}`.trim(); });
  const produceNotice = toProduce.length ? <div className="notice"><div><p>Da produrre, non si prepara: {toProduce.join(', ')}. Non serve un motivo: resta nell’ordine e parte con un’uscita successiva.</p></div></div> : null;
  const codeField = <div className="sheet-code">
    <label className="field"><span>Codice del foglio (in alto sul foglio stampato)</span><input name="sheetCode" autoComplete="off" maxLength={4} value={draft.sheet} onChange={e => setSheet(e.target.value)} placeholder="es. 7KQ3" aria-describedby="sheet-code-help" required={status.need}/></label>
    <div id="sheet-code-help">
      {check?.status === 'current' && <p className="form-help">Codice giusto: il foglio è quello attuale.</p>}
      {check?.status === 'after' && <div className="notice amber" role="status"><div><p>Dopo la stampa sono arrivati:</p><ul>{check.after.map((a, i) => { const t = label(a.lotId); return <li key={i}>{timeText(a.at)} · {t.code} lotto {t.lot} · +{n(a.quantity)} {t.unit}</li>; })}</ul><p>Il pronto prende le quantità del foglio; quello arrivato dopo resta fuori con il motivo «Arrivata dopo la stampa: parte la prossima volta».</p></div></div>}
      {reprint && <div className="notice amber" role="alert"><div><p>{SHEET_REPRINT_TEXT}</p><div className="page-actions"><button type="button" className="button secondary small" onClick={onReprint}><Printer size={16}/>Ristampa</button></div></div></div>}
      {!check && <div className="form-help sheet-missing"><p>Scrivi il codice che trovi in alto sul foglio firmato dal magazziniere: senza il foglio il carico non si conferma.</p><div className="page-actions"><button type="button" className="button secondary small" onClick={onReprint}><Printer size={16}/>Stampa il foglio</button></div></div>}
    </div>
  </div>;
  const changedNotice = changed ? <div className="notice amber" role="alert"><div><p>L’ordine è cambiato mentre la finestra era aperta. Controlla le righe e il foglio: le quantità già scritte restano, le righe nuove sono vuote.</p></div></div> : null;
  // Pedane e mezzo (F5): bozza nella conferma; senza bozza = «Come proposto» con il mezzo proposto.
  const loadDraft: LoadDraft = draft.load ?? {};
  const setLoad = (patch: Partial<LoadDraft>) => setDraft(d => ({ ...d, load: { ...(d.load ?? {}), ...patch } }));
  const loadFor = (lines: { lotId: string; quantity: number }[]) => buildLoad(state, order, loadDraft, loadedOf({ lines }), today);
  const startDiff = () => {
    if (check?.status === 'after') setDraft(d => ({ ...d, rows: { ...Object.fromEntries(sheetLines.map(l => [l.lotId, { q: String(l.quantity), reason: l.reason ?? '', note: '' }])), ...d.rows } }));
    // Pedane accese (P6, caso 26): le righe non scritte partono dai cartoni letti al carico; vince la carta.
    else setDraft(d => fillDraft(prefillDraft(d, state, order).draft, order));
    onDiff();
  };
  if (!diff) {
    const allLoad = loadFor(check?.status === 'after' ? sheetLines : allOpenLines(order));
    const load = allLoad.load;
    return <div className="confirm">
    {changedNotice}
    {resumedNotice}
    <div className="notice"><div><p>Prendi il foglio firmato dal magazziniere. Controlla che il foglio dica USCITA {exitN}.</p></div></div>
    {produceNotice}
    {codeField}
    <LoadPallets built={allLoad} draft={loadDraft} setLoad={setLoad} lot={lot} product={product}/>
    {admin && <ExitAmount order={order} lines={check?.status === 'after' ? sheetLines : allOpenLines(order)} lot={lot} product={product}/>}
    <div className="prepare-choice">
      {check?.status === 'after'
        ? <button type="button" className="button primary prepare-big" disabled={busy || reprint || !sheetLines.some(l => l.quantity > 0) || !load} onClick={() => load && onSheet(sheetLines, sheetCode, load)}><ClipboardCheck size={20}/>Pronto come da foglio stampato<small>le righe arrivate dopo restano fuori</small></button>
        : <button type="button" className="button primary prepare-big" disabled={busy || !ready || !load} onClick={() => load && onAll(sheetCode, load)}><ClipboardCheck size={20}/>Tutto come da foglio<small>righe e pedane come scritto sopra</small></button>}
      <button type="button" className="button secondary prepare-big" disabled={busy || reprint || !(ready || check?.status === 'after')} onClick={startDiff}><PenLine size={20}/>Ci sono differenze<small>righe scritte a penna sul foglio</small></button>
    </div>
  </div>;
  }

  // Righe senza le pedane (le pedane si controllano a parte, sotto, su quello che parte).
  const { built, problems } = buildConfirm(state, order, { ...draft, load: undefined }, admin ? 'amministrazione' : 'laboratorio', today, rowLabel);
  const rowsLoad = built ? buildLoad(state, order, loadDraft, loadedOf(built.action), today) : undefined;
  const rowProblems = (lotId: string) => problems.filter(p => p.lotId === lotId && (draft.tried || p.code === 'extra-not-free' || p.code === 'lot-in-production' || p.code === 'admin-only' || p.code === 'not-enough'));
  const setRow = (lotId: string, patch: Partial<RowDraft>) => setDraft(d => ({ ...d, rows: { ...d.rows, [lotId]: { ...(d.rows[lotId] ?? { q: '', reason: '', note: '' }), ...patch } } }));
  const reduced = rowIds.some(id => { const r = draft.rows[id]; const q = int(r?.q ?? ''); const other = r?.other ? Math.min(int(r.other.q) || 0, residual(id)) : 0; return Number.isFinite(q) && q < residual(id) - other; });
  const loserProblem = problems.find(p => p.code === 'losers');
  const losers = built?.losers ?? (loserProblem ? lostPreview(state, order, draft, today) : []);
  // Cartoni da togliere dalla pedana: righe ridotte con «non sta sul mezzo», «il cliente ne vuole meno» o «altro».
  const offPallet = rowIds.map(id => { const r = draft.rows[id]; const q = int(r?.q ?? ''); const other = r?.other ? Math.min(int(r.other.q) || 0, residual(id)) : 0; const rest = residual(id) - other; return { lotId: id, less: Number.isFinite(q) && q < rest ? rest - q : 0, reason: r?.reason }; })
    .filter(x => x.less > 0 && (x.reason === 'mezzo' || x.reason === 'cliente' || x.reason === 'altro'));
  return <div className="confirm">
    {changedNotice}
    {resumedNotice}
    <div className="notice"><div><p>Foglio dell’USCITA {exitN}. Le righe sono nello stesso ordine del foglio: cambia solo quelle con qualcosa scritto a penna.</p></div></div>
    {confirmPrefill(state, order.id) && <div className="notice amber" role="status" data-testid="conferma-dalle-letture"><div><p>{CARICO.prefilled}</p></div></div>}
    {produceNotice}
    {/* Correzione giro 1: senza codice (per esempio dopo «Ricomincia da capo») il campo torna anche qui. */}
    {status.blocked ? codeField : sheetCode && <p className="form-help">Codice del foglio: {sheetCode}</p>}
    <div className="prepare-rows">{rowIds.map(id => <ConfirmRow key={id} r={rowLabel(id)} lotId={id} open={residual(id)} row={draft.rows[id] ?? { q: '', reason: '', note: '' }} t={label(id)} admin={admin}
      state={state} today={today} taken={otherRowsTaken(draft, id)} problems={rowProblems(id)} setRow={patch => setRow(id, patch)} onUnclear={onUnclear}/>)}</div>
    {losers.length > 0 && <div className="notice amber" role="alert"><div>
      <p>Il lotto preso era prenotato per altri ordini. Salvando, la merce passa a questo ordine e loro la riprendono da altri lotti o la aspettano «da produrre»:</p>
      <ul>{losers.map(l => <li key={l.orderId}>{l.customer}: {n(l.quantity)} cartoni{l.ready ? ', già pronto: il suo pronto si annulla' : ''}</li>)}</ul>
      <label className="check-label"><input type="checkbox" name="confirmAccept" checked={draft.accept} onChange={e => setDraft(d => ({ ...d, accept: e.target.checked }))}/>La merce passa a questo ordine</label>
    </div></div>}
    {admin && (reduced || (order.toProduce ?? []).length > 0) && <label className="check-label"><input type="checkbox" name="closeRest" checked={draft.closeRest} onChange={e => setDraft(d => ({ ...d, closeRest: e.target.checked }))}/>Il cliente non vuole il resto: chiudi quello che non parte</label>}
    {offPallet.length > 0 && <div className="notice amber"><div><p>Togli dalla pedana e rimetti al loro posto:</p><ul>{offPallet.map(x => { const t = label(x.lotId); return <li key={x.lotId}>{n(x.less)} {t.unit} di {t.code} lotto {t.lot}</li>; })}</ul><label className="check-label"><input type="checkbox" name="offPallet" required/>Fatto: sulla pedana c’è solo il pronto</label></div></div>}
    {built && <Summary built={built.action} label={label} closeRest={draft.closeRest}/>}
    {built && admin && <ExitAmount order={order} lines={[...loadedOf(built.action)].map(([lotId, quantity]) => ({ lotId, quantity }))} lot={lot} product={product}/>}
    <LoadPallets built={rowsLoad} draft={loadDraft} setLoad={setLoad} lot={lot} product={product}/>
    {draft.tried && problems.filter(p => !p.lotId).map((p, i) => <p key={i} className="confirm-error" role="alert">{p.text}</p>)}
  </div>;
}

/** Anteprima degli ordini che perdono merce anche prima della spunta (stessa funzione del dominio). */
function lostPreview(state: State, order: Order, draft: ConfirmDraft, today: string) {
  return buildConfirm(state, order, { ...draft, accept: true }, 'amministrazione', today).built?.losers ?? [];
}

/**
 * Importo indicativo dell'uscita (pezzo G3): quello che parte adesso, al prezzo congelato nell'ordine. Solo per
 * l'amministrazione (prop admin); senza nessun prezzo (cliente scritto a mano, listino non importato) non c'è.
 */
function ExitAmount({ order, lines, lot, product }: { order: Order; lines: { lotId: string; quantity: number }[]; lot: (id: string) => Lot | undefined; product: (id: string) => Product | undefined }) {
  const v = exitAmountView(order, lines, id => lot(id)?.productId);
  if (!v) return null;
  const missing = v.missing.map(id => product(id)?.code ?? 'articolo').join(', ');
  return <div className="confirm-summary confirm-amount" aria-live="polite">
    <p>Importo indicativo di questa uscita: <span className="nowrap">{v.euro}</span>{missing ? ` senza ${missing} (prezzo mancante)` : ''}</p>
    <p className="form-help">{AMOUNT_NOTE.charAt(0).toUpperCase() + AMOUNT_NOTE.slice(1)}. Non va sul foglio di carico.</p>
  </div>;
}

/** Riepilogo di quello che si salva: lotti e cartoni, come andranno sul documento. */
function Summary({ built, label, closeRest }: { built: { lines?: { lotId: string; quantity: number }[]; extra?: { lotId: string; quantity: number }[]; broken?: { lotId: string; quantity: number }[] }; label: (id: string) => { code: string; lot: string; unit: string }; closeRest: boolean }) {
  const qty = new Map<string, number>();
  for (const l of built.lines ?? []) qty.set(l.lotId, (qty.get(l.lotId) ?? 0) + l.quantity);
  for (const e of built.extra ?? []) qty.set(e.lotId, (qty.get(e.lotId) ?? 0) + e.quantity);
  const rows = [...qty].filter(([, q]) => q > 0);
  const total = rows.reduce((t, [, q]) => t + q, 0);
  return <div className="confirm-summary" aria-live="polite">
    <p>Parte con questa uscita: {n(total)} {rows.length ? label(rows[0][0]).unit : ''}{closeRest ? '; il resto si chiude' : ''}</p>
    <ul>{rows.map(([id, q]) => { const t = label(id); return <li key={id}>{t.code} lotto {t.lot} × {n(q)}</li>; })}</ul>
    {(built.broken ?? []).length > 0 && <p>Cartoni rotti: {built.broken!.map(b => `${label(b.lotId).code} lotto ${label(b.lotId).lot} × ${n(b.quantity)}`).join(', ')}</p>}
  </div>;
}

type RowProps = {
  r: string; lotId: string; open: number; row: RowDraft; t: { code: string; name: string; lot: string; expiry: string; unit: string }; admin: boolean;
  state: State; today: string; taken: ReadonlyMap<string, number>; problems: ConfirmProblem[]; setRow: (patch: Partial<RowDraft>) => void; onUnclear: (note: string, row?: number) => void;
};
/** Una riga del foglio: cartoni presi, lotto diverso, motivo, cartone rotto, «non si legge». */
function ConfirmRow({ r, lotId, open, row, t, admin, state, today, taken, problems, setRow, onUnclear }: RowProps) {
  const [unclear, setUnclear] = useState<string | null>(null);
  const rowNumber = Number(r.slice(1)) || undefined;
  const other = row.other ? Math.min(int(row.other.q) || 0, open) : 0;
  const rest = open - other;
  const q = int(row.q);
  const isReduced = Number.isFinite(q) && q < rest;
  const extraHere = Number.isFinite(q) && q > rest ? q - rest : 0;
  const extraOther = row.other && int(row.other.q) > open ? int(row.other.q) - open : 0;
  const broken = rowBroken(row);
  const choices = row.other ? lotChoices(state, lotId, today, taken) : [];
  const stock = stockIndex(state, today);
  const id = (k: string) => `${k}-${lotId}`;
  const r4 = problems.find(p => p.code === 'extra-not-free' || p.code === 'lot-in-production');
  return <fieldset className="prepare-row confirm-row" aria-describedby={problems.length ? id('err') : undefined}>
    <legend><span className="confirm-r">{r}</span>{' '}{t.code} · {t.name}</legend>
    <p className="confirm-proposed">Sul foglio: lotto {t.lot} · {t.expiry} · {n(open)} {t.unit}</p>
    <div className="confirm-fields">
      <label className="field"><span>Cartoni presi del lotto {t.lot}</span><input id={id('q')} name={'pq-' + lotId} type="number" inputMode="numeric" min="0" step="1" max={admin ? undefined : rest} required value={row.q} onChange={e => setRow({ q: e.target.value })}/></label>
      {isReduced && <label className="field"><span>Perché mancano {n(rest - q)}?</span><select name={'pr-' + lotId} required value={row.reason} onChange={e => setRow({ reason: e.target.value as PreparedReason | '' })}><option value="">Scegli il motivo</option>{REASONS.map(x => <option key={x} value={x}>{PREPARED_REASON_NAMES[x]}</option>)}</select></label>}
      {isReduced && row.reason === 'altro' && <label className="field span-2"><span>Scrivi il motivo</span><input name={'pn-' + lotId} required maxLength={300} value={row.note} onChange={e => setRow({ note: e.target.value })} placeholder="es. cartone rotto"/></label>}
    </div>
    {isReduced && row.reason === 'altro' && <div className="confirm-broken">
      <label className="check-label"><input type="checkbox" checked={broken} onChange={e => setRow({ broken: e.target.checked })}/>È un cartone rotto ({n(rest - q)} {t.unit})</label>
      {broken && admin && <fieldset className="field segmented-field"><legend>Il cliente lo vuole dopo?</legend><div className="segmented two" role="radiogroup">
        {([['si', 'Sì, parte dopo'], ['no', 'No, chiudi']] as const).map(([v, text]) => <label key={v} className={row.later === v ? 'active' : ''}><input type="radio" name={'later-' + lotId} value={v} checked={row.later === v} onChange={() => setRow({ later: v })}/>{text}</label>)}
      </div><small>Dopo il salvataggio si apre lo scarto del cartone, già compilato.</small></fieldset>}
      {broken && !admin && <p className="form-help">Resta «da decidere»: l’amministrazione chiede al cliente e registra lo scarto.</p>}
      {!broken && noteSaysBroken(row.note) && <p className="form-help">La nota parla di un cartone rotto: spunta la casella se va scartato.</p>}
    </div>}
    {row.other && <div className="confirm-other">
      <label className="field span-2"><span>Lotto preso davvero</span><select name={'po-' + lotId} required value={row.other.lotId} onChange={e => setRow({ other: { ...row.other!, lotId: e.target.value } })}>
        <option value="">Scegli il lotto scritto sul foglio</option>
        {choices.map(c => <option key={c.lot.id} value={c.lot.id}>{c.lot.code} · {dayText(c.lot.expiry)} · {c.inProduction ? 'in produzione' : `${n(c.free)} liberi`}</option>)}
      </select></label>
      <label className="field"><span>Cartoni di quel lotto</span><input name={'poq-' + lotId} type="number" inputMode="numeric" min="1" step="1" required value={row.other.q} onChange={e => { const s = int(e.target.value); setRow({ other: { ...row.other!, q: e.target.value }, ...(Number.isFinite(s) && Number.isFinite(q) && q === rest ? { q: String(Math.max(0, open - Math.min(s, open))) } : {}) }); }}/></label>
      <button type="button" className="button ghost small" onClick={() => setRow({ other: undefined, q: String(open) })}><X size={16}/>Togli il lotto diverso</button>
      {row.other.lotId && stock.lot(row.other.lotId).reserved > 0 && <p className="form-help span-2">Il lotto {state.lots.find(l => l.id === row.other!.lotId)?.code} è prenotato anche per altri ordini: l’elenco è sotto le righe.</p>}
    </div>}
    {(extraHere > 0 || extraOther > 0) && admin && !r4 && <label className="check-label"><input type="checkbox" checked={row.agreed === true} onChange={e => setRow({ agreed: e.target.checked })}/>Cliente d’accordo per {n(extraHere + extraOther)} cartoni in più</label>}
    {problems.length > 0 && <div id={id('err')}>{problems.filter(p => p !== r4).map((p, i) => <p key={i} className="confirm-error" role="alert">{p.text}</p>)}</div>}
    {r4 && <div className="notice amber" role="alert"><div><p>{r4.code === 'extra-not-free' ? r4.text.replace(/^R\d+: /, '') : r4.text}</p><div className="page-actions">
      {r4.code === 'extra-not-free'
        ? <button type="button" className="button secondary small" onClick={() => setRow({ q: String(Math.min(Number.isFinite(q) ? q : rest, rest)), ...(row.other ? { other: { ...row.other, q: String(Math.min(int(row.other.q) || 0, open)) } } : {}), agreed: false })}>Tolti dal camion</button>
        : <button type="button" className="button secondary small" onClick={() => setRow({ other: undefined, reason: 'mancano' })}>Falli partire dopo</button>}
      <button type="button" className="button secondary small" onClick={() => setUnclear(r4.code === 'extra-not-free' ? `${r}: cartoni in più che sono di altri ordini` : `${r}: lotto preso ancora in produzione`)}>Segna da chiarire</button>
    </div></div></div>}
    {unclear !== null && <div className="confirm-unclear">
      <label className="field"><span>Che cosa non è chiaro su {r}?</span><input value={unclear} maxLength={300} onChange={e => setUnclear(e.target.value)} autoFocus/></label>
      <div className="page-actions"><button type="button" className="button primary small" disabled={!unclear.trim()} onClick={() => onUnclear(unclear.trim(), rowNumber)}><CircleHelp size={16}/>Segna da chiarire</button><button type="button" className="button ghost small" onClick={() => setUnclear(null)}>Annulla</button></div>
      <small>L’ordine resta da confermare: niente documento finché il carico non è chiaro.</small>
    </div>}
    {unclear === null && <div className="confirm-actions">
      {admin && !row.other && <button type="button" className="button secondary small" onClick={() => setRow({ other: { lotId: '', q: String(open) }, q: '0' })}><Repeat2 size={16}/>Lotto diverso</button>}
      <button type="button" className="button secondary small" onClick={() => setRow({ q: '0', reason: 'mezzo', other: undefined })}><Truck size={16}/>Parte al prossimo giro</button>
      <button type="button" className="button secondary small" onClick={() => setUnclear(`${r}: non si legge`)}><CircleHelp size={16}/>Non si legge</button>
    </div>}
    {!admin && <p className="form-help">Lotto diverso o cartoni in più: li riporta l’amministrazione.</p>}
  </fieldset>;
}

/** Scarto del cartone rotto (R7 v4): lot.scrap con brokenOf, già compilato. Con «da decidere» la domanda Sì/No. */
export function BrokenScrapForm({ order, entry, lot, product }: { order: Order; entry: OpenBroken | undefined; lot: Lot | undefined; product: Product | undefined }) {
  const [later, setLater] = useState<'si' | 'no' | ''>('');
  if (!entry || !lot) return <div className="notice amber" role="alert"><div><p>Lo scarto di questo cartone è già registrato, oppure il cartone non c’è più: chiudi la finestra.</p></div></div>;
  return <div className="confirm stack">
    <div className="notice"><div><p>Cartone rotto al carico di {order.customer}, uscita {entry.n}: {product?.code ?? ''} · {product?.name ?? ''} · lotto {lot.code} × {n(entry.quantity)} {product?.unit ?? ''}.</p><p>Lo scarto toglie il cartone dal magazzino. Prende solo merce libera: gli altri clienti non cambiano.</p></div></div>
    {entry.decide && <fieldset className="field segmented-field"><legend>Il laboratorio l’ha segnato «da decidere». Il cliente lo vuole dopo?</legend><div className="segmented two" role="radiogroup">
      {([['si', 'Sì, parte dopo'], ['no', 'No, chiudi']] as const).map(([v, text]) => <label key={v} className={later === v ? 'active' : ''}><input type="radio" name="later" value={v} required checked={later === v} onChange={() => setLater(v)}/>{text}</label>)}
    </div></fieldset>}
    <div className="form-grid">
      <label className="field"><span>Responsabile</span><input name="responsible" required maxLength={100} autoFocus/></label>
      <label className="field span-2"><span>Motivo</span><textarea name="reason" required maxLength={300} defaultValue={brokenScrapReason(order, entry.n)}/></label>
    </div>
    <p className="form-help">Se chiudi senza registrare, nelle cose da sistemare resta «Scarto non registrato».</p>
  </div>;
}
