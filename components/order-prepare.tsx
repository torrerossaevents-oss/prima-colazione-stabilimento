"use client";
/**
 * Finestra «Segna pronto – Uscita n» (uscite parziali, metodo approvato da Teo il 02/12/2026). Due strade:
 * «Tutto come da foglio» manda subito tutte le righe aperte, piene; «Ci sono differenze» mostra una riga per lotto
 * aperto con il residuo, da cambiare solo dove il foglio è diverso, e il motivo obbligatorio sulle righe ridotte.
 * Le regole stanno nel dominio (order.prepare): qui si raccolgono solo i campi del modulo (nomi pq-, pr-, pn-).
 * Se l'ordine cambia mentre la finestra è aperta (per esempio dopo un conflitto di salvataggio), le quantità scritte
 * restano, le righe nuove partono vuote e un avviso lo dice: un pronto ridotto non diventa mai pieno da solo.
 */
import { useState } from 'react';
import { ClipboardCheck, PenLine } from 'lucide-react';
import { openOrderLines, PREPARED_REASON_NAMES, type Lot, type Order, type PreparedReason, type Product } from '../lib/domain';

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
/** Motivi che si scelgono nella finestra (la correzione di una partenza è a parte, in fondo). */
const REASONS: PreparedReason[] = ['mancano', 'mezzo', 'cliente', 'altro', 'correzione'];

export function PrepareForm({ order, exitN, lot, product, diff, onDiff, onAll, busy }: { order: Order; exitN: number; lot: (id: string) => Lot | undefined; product: (id: string) => Product | undefined; diff: boolean; onDiff: () => void; onAll: () => void; busy: boolean }) {
  const open = openOrderLines(order);
  const [rows, setRows] = useState<Record<string, { q: string; reason: string }>>(() => Object.fromEntries(open.map(l => [l.lotId, { q: String(l.quantity - l.shipped), reason: '' }])));
  // Righe aperte all'apertura della finestra: se cambiano, si avvisa.
  const signature = open.map(l => `${l.lotId}:${l.quantity - l.shipped}`).join('|');
  const [startSignature] = useState(signature);
  const changed = signature !== startSignature;
  const rowOf = (lotId: string) => rows[lotId] ?? { q: '', reason: '' };
  const setRow = (lotId: string, patch: Partial<{ q: string; reason: string }>) => setRows(prev => ({ ...prev, [lotId]: { ...(prev[lotId] ?? { q: '', reason: '' }), ...patch } }));
  const changedNotice = changed ? <div className="notice amber" role="alert"><div><p>L’ordine è cambiato mentre la finestra era aperta. Controlla le righe e il foglio: le quantità già scritte restano, le righe nuove sono vuote.</p></div></div> : null;
  const label = (lotId: string) => { const l = lot(lotId); const p = product(l?.productId ?? ''); return { code: p?.code ?? '—', name: p?.name ?? 'Articolo non disponibile', lot: l?.code ?? '—', expiry: l?.expiry ? l.expiry.split('-').reverse().join('/') : 'senza scadenza', unit: p?.unit ?? '' }; };
  // Cartoni da togliere dalla pedana: righe ridotte con «non sta sul mezzo», «il cliente ne vuole meno» o «altro».
  const offPallet = open.map(l => { const r = rowOf(l.lotId); const q = Number(r?.q); const residual = l.quantity - l.shipped; return { lotId: l.lotId, less: Number.isFinite(q) && q >= 0 && q < residual ? residual - q : 0, reason: r?.reason }; })
    .filter(x => x.less > 0 && (x.reason === 'mezzo' || x.reason === 'cliente' || x.reason === 'altro'));
  if (!diff) return <>
    {changedNotice}
    <div className="notice"><div><p>Controlla che il foglio dica USCITA {exitN}.</p></div></div>
    <div className="prepare-choice">
      <button type="button" className="button primary prepare-big" disabled={busy} onClick={onAll}><ClipboardCheck size={20}/>Tutto come da foglio<small>nessuna differenza</small></button>
      <button type="button" className="button secondary prepare-big" disabled={busy} onClick={onDiff}><PenLine size={20}/>Ci sono differenze<small>scrivo le quantità</small></button>
    </div>
  </>;
  return <>
    {changedNotice}
    <div className="notice"><div><p>Controlla che il foglio dica USCITA {exitN}. Cambia solo le righe diverse dal foglio; su ogni riga ridotta scegli il motivo.</p></div></div>
    <div className="prepare-rows">{open.map(l => {
      const t = label(l.lotId); const residual = l.quantity - l.shipped; const r = rowOf(l.lotId); const q = Number(r.q); const reduced = r.q !== '' && Number.isFinite(q) && q < residual;
      return <fieldset key={l.lotId} className="prepare-row">
        <legend>{t.code} · {t.name} · lotto {t.lot} · {t.expiry}</legend>
        <label className="field"><span>Quantità pronta (residuo {n(residual)} {t.unit})</span><input name={'pq-' + l.lotId} type="number" min="0" max={residual} step="1" required value={r.q} onChange={e => setRow(l.lotId, { q: e.target.value })}/></label>
        {reduced && <label className="field"><span>Motivo</span><select name={'pr-' + l.lotId} required value={r.reason} onChange={e => setRow(l.lotId, { reason: e.target.value })}><option value="">Scegli il motivo</option>{REASONS.map(x => <option key={x} value={x}>{PREPARED_REASON_NAMES[x]}</option>)}</select></label>}
        {reduced && r.reason === 'altro' && <label className="field"><span>Scrivi il motivo</span><input name={'pn-' + l.lotId} required maxLength={300}/></label>}
      </fieldset>;
    })}</div>
    {offPallet.length > 0 && <div className="notice amber"><div><p>Togli dalla pedana e rimetti al loro posto:</p><ul>{offPallet.map(x => { const t = label(x.lotId); return <li key={x.lotId}>{n(x.less)} {t.unit} di {t.code} lotto {t.lot}</li>; })}</ul><label className="check-label"><input type="checkbox" name="offPallet" required/>Fatto: sulla pedana c’è solo il pronto</label></div></div>}
  </>;
}
