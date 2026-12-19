"use client";
/**
 * Pedane e mezzo nella pagina «Conferma del carico» (flusso completo, pezzo F5 del progetto v4; Teo, 14/12/2026: «se il
 * magazziniere dice se è una pedana intera o mista ecc deve rimanere in uno storico»). Si vede la proposta (le stesse
 * pedane del foglio stampato, ricalcolate su quello che parte davvero) e, se il foglio dice altro, «Pedane diverse» per
 * scriverle pedana per pedana: tipo (intera / resto / mista), lotti e cartoni, con le somme per lotto controllate dal
 * vivo. Mezzo facoltativo (si chiede alla partenza, revisione del reparto 17/12): con «consegniamo noi» quello proposto
 * (piano attivo o unico mezzo attivo) è già scelto; vuoto senza proposta, e si salva lo stesso. Con «ritira» nessun nostro
 * mezzo. Calcoli e frasi in lib/load-confirm.ts.
 */
import { Layers3, Plus, RotateCcw, X } from 'lucide-react';
import { LOAD_PALLET_KIND_NAMES, LOAD_PALLET_KINDS, type Lot, type Product } from '../lib/domain';
import { type BuiltLoad, type LoadDraft, type LoadPalletDraft } from '../lib/load-confirm';

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);

type Props = {
  /** Pedane calcolate (buildLoad); assente = le righe non sono ancora a posto. */
  built?: BuiltLoad;
  draft: LoadDraft;
  setLoad: (patch: Partial<LoadDraft>) => void;
  lot: (id: string) => Lot | undefined;
  product: (id: string) => Product | undefined;
};

export function LoadPallets({ built, draft, setLoad, lot, product }: Props) {
  const lotText = (lotId: string) => { const l = lot(lotId); const p = product(l?.productId ?? ''); return `${p?.code ?? 'articolo'} lotto ${l?.code ?? '—'}`; };
  const unit = (lotId: string) => product(lot(lotId)?.productId ?? '')?.unit ?? '';
  // Articoli in confezioni (caso 5 del ricontrollo, 17/12/2026): il campo è in cartoni come il foglio della pedana, con
  // i pezzi per cartone scritti accanto; con 1 per cartone tutto come prima. Conversione in lib/load-confirm.ts.
  const per = (lotId: string) => { const k = product(lot(lotId)?.productId ?? '')?.unitsPerBox; return typeof k === 'number' && k > 1 ? k : 1; };
  const qtyText = (lotId: string, q: number) => { const k = per(lotId); const u = unit(lotId);
    return k > 1 ? `${n(Math.ceil(q / k))} ${Math.ceil(q / k) === 1 ? 'cartone' : 'cartoni'} (${n(q)} ${u})` : `${n(q)}${u && u !== 'CRT' ? ` ${u}` : ''}`; };
  if (!built) return <section className="lcp-confirm" aria-labelledby="lcp-title">
    <h3 id="lcp-title" className="lcp-title"><Layers3 size={18}/>Pedane e mezzo</h3>
    <p className="form-help">Le pedane si controllano quando le righe sopra sono a posto.</p>
  </section>;
  const manual = draft.pallets;
  const setPallets = (pallets: LoadPalletDraft[]) => setLoad({ pallets });
  const edit = (i: number, f: (p: LoadPalletDraft) => LoadPalletDraft) => manual && setPallets(manual.map((p, j) => j === i ? f({ k: p.k, r: p.r.map(x => ({ ...x })) }) : p));
  const lotIds = [...new Set([...built.sums.map(x => x.lotId), ...(manual ?? []).flatMap(p => p.r.map(x => x.lotId)).filter(Boolean)])];
  const wrong = built.sums.filter(x => x.got !== x.want);
  const { mode, value, proposal, choices } = built.vehicle;
  const proposedText = proposal.vehicleId && value === proposal.vehicleId ? (proposal.why === 'piano' ? 'Proposto: è il mezzo del piano di carico.' : choices.length === 1 ? 'Proposto: è l’unico mezzo attivo.' : 'Proposto: è l’unico mezzo con l’ATP valido.') : '';
  return <section className="lcp-confirm" aria-labelledby="lcp-title">
    <div className="lcp-head">
      <h3 id="lcp-title" className="lcp-title"><Layers3 size={18}/>Pedane e mezzo</h3>
      <p className="lcp-count">{n(built.pallets.length)} {built.pallets.length === 1 ? 'pedana' : 'pedane'} · {manual ? 'scritte dal foglio' : 'come proposto'}</p>
    </div>
    {!manual ? <>
      <ol className="lcp-list">{built.pallets.map((p, i) => <li key={i}>
        <span className="confirm-r">P{i + 1}</span>
        <span>{LOAD_PALLET_KIND_NAMES[p.k]} · {p.r.map(([id, q]) => `${lotText(id)} × ${qtyText(id, q)}`).join(', ')}</span>
      </li>)}</ol>
      <div className="confirm-actions"><button type="button" className="button secondary small" onClick={() => setPallets(built.boxDraft)}><Layers3 size={16}/>Pedane diverse dal foglio</button></div>
    </> : <>
      <div className="lcp-pallets">{manual.map((p, i) => <fieldset key={i} className="lcp-pallet">
        <legend><span className="confirm-r">P{i + 1}</span></legend>
        <div className="segmented" role="radiogroup" aria-label={`Tipo della pedana P${i + 1}`}>
          {LOAD_PALLET_KINDS.map(k => <label key={k} className={p.k === k ? 'active' : ''}><input type="radio" name={`pk-${i}`} value={k} checked={p.k === k} onChange={() => edit(i, x => ({ ...x, k }))}/>{LOAD_PALLET_KIND_NAMES[k]}</label>)}
        </div>
        {p.r.map((row, j) => <div key={j} className="lcp-row">
          <label className="field"><span>Lotto</span><select name={`pl-${i}-${j}`} value={row.lotId} onChange={e => edit(i, x => { x.r[j].lotId = e.target.value; return x; })}>
            <option value="">Scegli il lotto</option>
            {lotIds.map(id => <option key={id} value={id}>{lotText(id)}</option>)}
          </select></label>
          <label className="field"><span>{per(row.lotId) > 1 ? <>Cartoni <span className="lcp-per">da {n(per(row.lotId))} {unit(row.lotId)}</span></> : 'Cartoni'}</span><input name={`plq-${i}-${j}`} type="number" inputMode="numeric" min="1" step="1" value={row.q} onChange={e => edit(i, x => { x.r[j].q = e.target.value; return x; })}/></label>
          <button type="button" className="icon-button" aria-label={`Togli la riga ${j + 1} da P${i + 1}`} onClick={() => edit(i, x => ({ ...x, r: x.r.filter((_, h) => h !== j) }))}><X size={17}/></button>
        </div>)}
        <div className="confirm-actions">
          <button type="button" className="button ghost small" onClick={() => edit(i, x => ({ ...x, r: [...x.r, { lotId: '', q: '' }] }))}><Plus size={16}/>Aggiungi un lotto</button>
          <button type="button" className="button ghost small" onClick={() => setPallets(manual.filter((_, j) => j !== i))}><X size={16}/>Togli P{i + 1}</button>
        </div>
      </fieldset>)}</div>
      <div className="confirm-actions">
        <button type="button" className="button secondary small" onClick={() => setPallets([...manual, { k: 'strati', r: [{ lotId: '', q: '' }] }])}><Plus size={16}/>Aggiungi una pedana</button>
        <button type="button" className="button ghost small" onClick={() => setLoad({ pallets: undefined })}><RotateCcw size={16}/>Come proposto</button>
      </div>
      <div className="lcp-sums" aria-live="polite">
        <p>Somme per lotto, pedane su quello che parte:</p>
        <ul>{built.sums.map(x => <li key={x.lotId} className={x.got !== x.want ? 'off' : ''}>{lotText(x.lotId)}: {n(x.got)} su {n(x.want)} {x.per ? `cartoni (${n(x.wantUnits ?? 0)} ${unit(x.lotId)})` : unit(x.lotId)}{x.got < x.want ? `, mancano ${n(x.want - x.got)}` : x.got > x.want ? `, ${n(x.got - x.want)} in più` : ''}</li>)}</ul>
      </div>
    </>}
    <div className="lcp-fields">
      {mode === 'ritira'
        ? <p className="form-help span-2">Ritira il cliente: nessun nostro mezzo.</p>
        : <label className="field span-2"><span>Mezzo (facoltativo, si sceglie alla partenza)</span>
          <select name="loadVehicle" value={value} onChange={e => setLoad({ vehicleId: e.target.value })} aria-describedby="load-vehicle-help">
            <option value="">Scegli il mezzo</option>
            {choices.map(c => <option key={c.vehicle.id} value={c.vehicle.id} disabled={c.atp === 'expired' || c.atp === 'missing'}>{c.vehicle.name} · {c.vehicle.plate}{c.atp === 'expired' ? ' · ATP scaduto' : c.atp === 'missing' ? ' · manca la scadenza ATP' : ''}</option>)}
          </select>
          <small id="load-vehicle-help">{proposedText || (choices.length ? '' : 'Nessun mezzo attivo: aggiungilo in Configurazione.')}</small>
        </label>}
      <label className="field"><span>EPAL consegnate</span><input name="loadEpal" type="number" inputMode="numeric" min="0" max="999" step="1" value={draft.epalOut ?? String(built.pallets.length)} onChange={e => setLoad({ epalOut: e.target.value })}/></label>
      {mode !== 'ritira' && <label className="field"><span>Autista (facoltativo)</span><input name="loadDriver" maxLength={60} autoComplete="off" value={draft.driver ?? ''} onChange={e => setLoad({ driver: e.target.value })}/></label>}
    </div>
    {built.warnings.length > 0 && <div className="notice amber" role="status"><div><ul>{built.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div></div>}
    {built.problems.map((p, i) => <p key={i} className="confirm-error" role="alert">{p}</p>)}
    {manual && wrong.length > 0 && <p className="form-help">Correggi i cartoni come sul foglio oppure torna a «Come proposto».</p>}
  </section>;
}
