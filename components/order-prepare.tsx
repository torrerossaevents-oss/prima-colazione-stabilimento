"use client";
/**
 * Finestra «Segna pronto – Uscita n» (uscite parziali, metodo approvato da Teo il 02/12/2026). Due strade:
 * «Tutto come da foglio» manda subito tutte le righe aperte, piene; «Ci sono differenze» mostra una riga per lotto
 * aperto con il residuo, da cambiare solo dove il foglio è diverso, e il motivo obbligatorio sulle righe ridotte.
 * Le regole stanno nel dominio (order.prepare): qui si raccolgono solo i campi del modulo (nomi pq-, pr-, pn-).
 * Se l'ordine cambia mentre la finestra è aperta (per esempio dopo un conflitto di salvataggio), le quantità scritte
 * restano, le righe nuove partono vuote e un avviso lo dice: un pronto ridotto non diventa mai pieno da solo.
 * Passo 2: il «da produrre» non si prepara e non vuole un motivo (B8). Se dopo l'ultima partenza l'ordine ha ricevuto o
 * rilasciato merce, serve il «Codice del foglio» (B7): la strada la sceglie il gestionale (checkSheetCode).
 */
import { useState } from 'react';
import { ClipboardCheck, PenLine, Repeat } from 'lucide-react';
import { checkSheetCode, openOrderLines, orderShipments, PREPARED_REASON_NAMES, toProduceShown, type Lot, type Order, type PreparedReason, type Product } from '../lib/domain';

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
/** Motivi che si scelgono nella finestra (la correzione di una partenza è a parte, in fondo). */
const REASONS: PreparedReason[] = ['mancano', 'mezzo', 'cliente', 'altro', 'dopo', 'correzione'];
const timeText = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso)).replace(', ', ' alle ');

export function PrepareForm({ order, exitN, lot, product, diff, onDiff, onAll, onAllOtherLot, onSheet, busy }: { order: Order; exitN: number; lot: (id: string) => Lot | undefined; product: (id: string) => Product | undefined; diff: boolean; onDiff: () => void; onAll: () => void;
  /**
   * «Il magazziniere ha preso un altro lotto»: con una riga sola, pronto come da foglio e subito «Lotto preso diverso»
   * (simulazioni, 14/12); con più righe si va alle differenze, dove si spuntano le righe giuste (collaudo, 14/12).
   */
  onAllOtherLot?: () => void;
  onSheet: (lines: { lotId: string; quantity: number; reason?: PreparedReason }[]) => void; busy: boolean }) {
  const open = openOrderLines(order);
  const [rows, setRows] = useState<Record<string, { q: string; reason: string }>>(() => Object.fromEntries(open.map(l => [l.lotId, { q: String(l.quantity - l.shipped), reason: '' }])));
  // Righe aperte all'apertura della finestra: se cambiano, si avvisa.
  const signature = open.map(l => `${l.lotId}:${l.quantity - l.shipped}`).join('|');
  const [startSignature] = useState(signature);
  const changed = signature !== startSignature;
  const rowOf = (lotId: string) => rows[lotId] ?? { q: '', reason: '' };
  const setRow = (lotId: string, patch: Partial<{ q: string; reason: string }>) => setRows(prev => ({ ...prev, [lotId]: { ...(prev[lotId] ?? { q: '', reason: '' }), ...patch } }));
  // Prima di ogni uso (anche nel riquadro «arrivati dopo la stampa» del codice del foglio).
  const label = (lotId: string) => { const l = lot(lotId); const p = product(l?.productId ?? ''); return { code: p?.code ?? '—', name: p?.name ?? 'Articolo non disponibile', lot: l?.code ?? '—', expiry: l?.expiry ? l.expiry.split('-').reverse().join('/') : 'senza scadenza', unit: p?.unit ?? '' }; };
  // Codice del foglio (B7): serve solo se dopo l'ultima partenza l'ordine ha ricevuto o rilasciato merce.
  const [code, setCode] = useState('');
  const lastOut = orderShipments(order).map(sh => sh.at).sort().at(-1) ?? '';
  const needCode = (order.log ?? []).some(e => e.at > lastOut);
  const check = code.trim().length === 4 ? checkSheetCode(order, code) : undefined;
  const ready = !needCode || check?.status === 'current';
  // «Arrivata dopo la stampa»: quantità del foglio, il resto fuori dal pronto con il motivo 'dopo'.
  const sheetLines = check?.status === 'after' ? open.map(l => { const residual = l.quantity - l.shipped; const q = Math.min(residual, check.sheet.find(x => x.lotId === l.lotId)?.quantity ?? 0); return { lotId: l.lotId, quantity: q, ...(q < residual ? { reason: 'dopo' as const } : {}) }; }) : [];
  const toProduce = (order.toProduce ?? []).map(x => { const s = toProduceShown(order, x, product(x.productId)); return `${s.code ?? 'articolo'} ${n(x.quantity)} ${s.unit ?? ''}`.trim(); });
  const produceNotice = toProduce.length ? <div className="notice"><div><p>Da produrre, non si prepara: {toProduce.join(', ')}. Non serve un motivo: resta nell’ordine e parte con un’uscita successiva.</p></div></div> : null;
  const codeField = needCode ? <div className="sheet-code">
    <label className="field"><span>Codice del foglio (in alto sul foglio stampato)</span><input name="sheetCode" autoComplete="off" maxLength={4} value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="es. 7KQ3"/></label>
    {check?.status === 'current' && <p className="form-help">Codice giusto: il foglio è quello attuale.</p>}
    {check?.status === 'after' && <div className="notice amber" role="status"><div><p>Dopo la stampa sono arrivati:</p><ul>{check.after.map((a, i) => { const t = label(a.lotId); return <li key={i}>{timeText(a.at)} · {t.code} lotto {t.lot} · +{n(a.quantity)} {t.unit}</li>; })}</ul><p>Il pronto prende le quantità del foglio; quello arrivato dopo resta fuori con il motivo «Arrivata dopo la stampa: parte la prossima volta».</p></div></div>}
    {check?.status === 'reprint' && <div className="notice amber" role="alert"><div><p>Ristampa e ricontrolla la pedana: le righe dell’ordine sono cambiate dopo questo foglio, oppure il codice non è di questo ordine.</p></div></div>}
    {!check && <p className="form-help">L’ordine ha ricevuto o rilasciato merce dopo l’ultima partenza: scrivi il codice per sapere se il foglio è ancora giusto.</p>}
  </div> : null;
  const changedNotice = changed ? <div className="notice amber" role="alert"><div><p>L’ordine è cambiato mentre la finestra era aperta. Controlla le righe e il foglio: le quantità già scritte restano, le righe nuove sono vuote.</p></div></div> : null;
  // Cartoni da togliere dalla pedana: righe ridotte con «non sta sul mezzo», «il cliente ne vuole meno» o «altro».
  const offPallet = open.map(l => { const r = rowOf(l.lotId); const q = Number(r?.q); const residual = l.quantity - l.shipped; return { lotId: l.lotId, less: Number.isFinite(q) && q >= 0 && q < residual ? residual - q : 0, reason: r?.reason }; })
    .filter(x => x.less > 0 && (x.reason === 'mezzo' || x.reason === 'cliente' || x.reason === 'altro'));
  // Più righe: quale lotto è cambiato lo dice la casella di ogni riga, nelle differenze.
  const [altHint, setAltHint] = useState(false);
  const otherLot = () => { if (open.length > 1) { setAltHint(true); startDiff(); } else onAllOtherLot?.(); };
  const startDiff = () => { if (check?.status === 'after') setRows(Object.fromEntries(sheetLines.map(l => [l.lotId, { q: String(l.quantity), reason: l.reason ?? '' }]))); onDiff(); };
  if (!diff) return <>
    {changedNotice}
    <div className="notice"><div><p>Controlla che il foglio dica USCITA {exitN}.</p></div></div>
    {produceNotice}
    {codeField}
    <div className="prepare-choice">
      {check?.status === 'after'
        ? <button type="button" className="button primary prepare-big" disabled={busy || !sheetLines.some(l => l.quantity > 0)} onClick={() => onSheet(sheetLines)}><ClipboardCheck size={20}/>Pronto come da foglio stampato<small>le righe arrivate dopo restano fuori</small></button>
        : <button type="button" className="button primary prepare-big" disabled={busy || !ready} onClick={onAll}><ClipboardCheck size={20}/>Tutto come da foglio<small>nessuna differenza</small></button>}
      <button type="button" className="button secondary prepare-big" disabled={busy || !(ready || check?.status === 'after')} onClick={startDiff}><PenLine size={20}/>Ci sono differenze<small>scrivo le quantità</small></button>
    </div>
    {onAllOtherLot && check?.status !== 'after' && <div className="prepare-otherlot">
      <button type="button" className="button ghost" disabled={busy || !ready} onClick={otherLot}><Repeat size={18} aria-hidden="true"/>Quantità come da foglio, ma il magazziniere ha preso un altro lotto</button>
      <p className="form-help">{open.length > 1 ? 'Poi spunti le righe con l’altro lotto: dopo il pronto si apre «Lotto preso diverso» per ognuna.' : 'Segna pronto e apre subito «Lotto preso diverso»: nel documento va il lotto caricato davvero.'}</p>
    </div>}
  </>;
  return <>
    {changedNotice}
    <div className="notice"><div><p>Controlla che il foglio dica USCITA {exitN}. Cambia solo le righe diverse dal foglio; su ogni riga ridotta scegli il motivo.</p></div></div>
    {altHint && <div className="notice amber" role="status"><div><p>Spunta «Il magazziniere ha preso un altro lotto» sulle righe dove l’ha preso: dopo il pronto si apre «Lotto preso diverso» per ognuna, una dopo l’altra.</p></div></div>}
    {produceNotice}
    <div className="prepare-rows">{open.map(l => {
      const t = label(l.lotId); const residual = l.quantity - l.shipped; const r = rowOf(l.lotId); const q = Number(r.q); const reduced = r.q !== '' && Number.isFinite(q) && q < residual;
      return <fieldset key={l.lotId} className="prepare-row">
        <legend>{t.code} · {t.name} · lotto {t.lot} · {t.expiry}</legend>
        <label className="field"><span>Quantità pronta (residuo {n(residual)} {t.unit})</span><input name={'pq-' + l.lotId} type="number" min="0" max={residual} step="1" required value={r.q} onChange={e => setRow(l.lotId, { q: e.target.value })}/></label>
        {reduced && <label className="field"><span>Motivo</span><select name={'pr-' + l.lotId} required value={r.reason} onChange={e => setRow(l.lotId, { reason: e.target.value })}><option value="">Scegli il motivo</option>{REASONS.map(x => <option key={x} value={x}>{PREPARED_REASON_NAMES[x]}</option>)}</select></label>}
        {reduced && r.reason === 'altro' && <label className="field"><span>Scrivi il motivo</span><input name={'pn-' + l.lotId} required maxLength={300}/></label>}
        {onAllOtherLot && <label className="check-label prepare-alt"><input type="checkbox" name={'alt-' + l.lotId}/>Il magazziniere ha preso un altro lotto: dopo il pronto scelgo quale</label>}
      </fieldset>;
    })}</div>
    {(() => {
      // Il resto delle righe ridotte non sparisce: resta nell'ordine per un'uscita successiva (osservatore, 14/12).
      const rest = open.map(l => { const q = Number(rowOf(l.lotId).q); const residual = l.quantity - l.shipped; return rowOf(l.lotId).q !== '' && Number.isFinite(q) && q < residual ? { lotId: l.lotId, less: residual - q } : undefined; }).filter(Boolean) as { lotId: string; less: number }[];
      return rest.length > 0 && <div className="notice prepare-rest"><div><p>Il resto ({rest.map(x => `${n(x.less)} ${label(x.lotId).unit} di ${label(x.lotId).code}`).join(', ')}) resta nell’ordine e parte con l’uscita {exitN + 1}. Se il cliente non lo vuole più, dopo la partenza usa «Annulla il residuo» sull’ordine.</p></div></div>;
    })()}
    {offPallet.length > 0 && <div className="notice amber"><div><p>Togli dalla pedana e rimetti al loro posto:</p><ul>{offPallet.map(x => { const t = label(x.lotId); return <li key={x.lotId}>{n(x.less)} {t.unit} di {t.code} lotto {t.lot}</li>; })}</ul><label className="check-label"><input type="checkbox" name="offPallet" required/>Fatto: sulla pedana c’è solo il pronto</label></div></div>}
  </>;
}
