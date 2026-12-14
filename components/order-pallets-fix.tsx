"use client";
/**
 * «Correggi le pedane» (flusso completo, pezzo F5b del progetto v4; azione order.palletsFix, solo amministrazione).
 * Si sceglie l'uscita (quella partita o il pronto in corso), si riscrivono le pedane come sul foglio firmato, pedana per
 * pedana, con le somme per lotto controllate dal vivo. Il salvataggio aggiunge la versione v+1 con il motivo: quelle di
 * prima restano nello storico. Mezzo, EPAL e autista restano quelli registrati. La finestra la apre «Altro › Correggi le
 * pedane» della scheda dell'ordine (e, con F8a, l'avviso «Pedane dell'uscita n da aggiornare»).
 * Qui anche PalletsEditor e PalletSums, usati pure da «Lotto partito diverso» (order-fix-lot.tsx). Calcoli e frasi in
 * lib/dispatch-input.ts (checkPallets, exitLoad); prove in tests/fix-lot-input.test.ts.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Plus, RotateCcw, X } from 'lucide-react';
import { LOAD_PALLET_KIND_NAMES, LOAD_PALLET_KINDS, LOADS_TOO_MANY_TEXT, LOADS_WARN_TEXT, type Order, type Product, type State } from '../lib/domain';
import { checkPallets, palletsFixExits, type ExitLoad } from '../lib/dispatch-input';
import { palletsDraftOf, type LoadPalletDraft, type LoadSum } from '../lib/load-confirm';

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);

export function Field({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: ReactNode }) {
  return <label className={'field' + (wide ? ' span-2' : '')}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

/** «00123 lotto 261204» dal lotto (anche archiviato). */
export function lotNamer(state: Pick<State, 'lots'>, product: (id: string) => Product | undefined) {
  return (lotId: string) => { const l = state.lots.find(x => x.id === lotId); const p = product(l?.productId ?? ''); return `${p?.code ?? 'articolo'} lotto ${l?.code ?? '(archiviato)'}`; };
}

/** Pedane scritte a mano: tipo (intera / resto / mista), lotti e cartoni, pedane e righe da aggiungere o togliere. */
export function PalletsEditor({ id, draft, setDraft, lotIds, lotText }: { id: string; draft: LoadPalletDraft[]; setDraft: (d: LoadPalletDraft[]) => void; lotIds: string[]; lotText: (lotId: string) => string }) {
  const edit = (i: number, f: (p: LoadPalletDraft) => LoadPalletDraft) => setDraft(draft.map((p, j) => j === i ? f({ k: p.k, r: p.r.map(x => ({ ...x })) }) : p));
  return <>
    <div className="lcp-pallets">{draft.map((p, i) => <fieldset key={i} className="lcp-pallet">
      <legend><span className="confirm-r">P{i + 1}</span></legend>
      <div className="segmented" role="radiogroup" aria-label={`Tipo della pedana P${i + 1}`}>
        {LOAD_PALLET_KINDS.map(k => <label key={k} className={p.k === k ? 'active' : ''}><input type="radio" name={`${id}-k-${i}`} value={k} checked={p.k === k} onChange={() => edit(i, x => ({ ...x, k }))}/>{LOAD_PALLET_KIND_NAMES[k]}</label>)}
      </div>
      {p.r.map((row, j) => <div key={j} className="lcp-row">
        <label className="field"><span>Lotto</span><select name={`${id}-l-${i}-${j}`} value={row.lotId} onChange={e => edit(i, x => { x.r[j].lotId = e.target.value; return x; })}>
          <option value="">Scegli il lotto</option>
          {lotIds.map(lotId => <option key={lotId} value={lotId}>{lotText(lotId)}</option>)}
        </select></label>
        <label className="field"><span>Cartoni</span><input name={`${id}-q-${i}-${j}`} type="number" inputMode="numeric" min="1" step="1" value={row.q} onChange={e => edit(i, x => { x.r[j].q = e.target.value; return x; })}/></label>
        <button type="button" className="icon-button" aria-label={`Togli la riga ${j + 1} da P${i + 1}`} onClick={() => edit(i, x => ({ ...x, r: x.r.filter((_, h) => h !== j) }))}><X size={17}/></button>
      </div>)}
      <div className="confirm-actions">
        <button type="button" className="button ghost small" onClick={() => edit(i, x => ({ ...x, r: [...x.r, { lotId: '', q: '' }] }))}><Plus size={16}/>Aggiungi un lotto</button>
        <button type="button" className="button ghost small" onClick={() => setDraft(draft.filter((_, j) => j !== i))}><X size={16}/>Togli P{i + 1}</button>
      </div>
    </fieldset>)}</div>
    <div className="confirm-actions">
      <button type="button" className="button secondary small" onClick={() => setDraft([...draft, { k: 'strati', r: [{ lotId: '', q: '' }] }])}><Plus size={16}/>Aggiungi una pedana</button>
    </div>
  </>;
}

/** Somme per lotto dal vivo: «00123 lotto 261204: 30 su 30 CRT», con quanto manca o è in più. */
export function PalletSums({ sums, lotText, unit, departed }: { sums: LoadSum[]; lotText: (lotId: string) => string; unit: (lotId: string) => string; departed: boolean }) {
  return <div className="lcp-sums" aria-live="polite">
    <p>Somme per lotto, pedane su {departed ? 'quello che è partito' : 'quello che parte'}:</p>
    <ul>{sums.map(x => <li key={x.lotId} className={x.got !== x.want ? 'off' : ''}>{lotText(x.lotId)}: {n(x.got)} su {n(x.want)} {unit(x.lotId)}{x.got < x.want ? `, mancano ${n(x.want - x.got)}` : x.got > x.want ? `, ${n(x.got - x.want)} in più` : ''}</li>)}</ul>
  </div>;
}

/** Elenco in sola lettura di una versione: «P1 mista · 00123 lotto 261204 × 30, …»; changed = pedane che cambiano. */
export function PalletList({ pallets, lotText, changed = [] }: { pallets: ExitLoad['last']['pallets']; lotText: (lotId: string) => string; changed?: number[] }) {
  return <ol className="lcp-list">{pallets.map((p, i) => <li key={i}>
    <span className="confirm-r">P{i + 1}</span>
    <span>{LOAD_PALLET_KIND_NAMES[p.k]} · {p.r.map(([lotId, q]) => `${lotText(lotId)} × ${n(q)}`).join(', ')}{changed.includes(i) && <span className="fx-changed">cambia</span>}</span>
  </li>)}</ol>;
}

/** Campi nascosti per fixAction: le pedane scritte (JSON) e, se non tornano, il problema (pulsante spento). */
export function PalletsHidden({ load, problem }: { load?: string; problem?: string }) {
  return <>{load !== undefined && <input type="hidden" name="load" value={load}/>}{problem && <input type="hidden" name="loadError" value={problem}/>}</>;
}

function PalletsFixBody({ order, x, state, product, onBlocked }: { order: Order; x: ExitLoad; state: State; product: (id: string) => Product | undefined; onBlocked: (blocked: boolean) => void }) {
  const [draft, setDraft] = useState<LoadPalletDraft[]>(() => palletsDraftOf(x.last.pallets));
  const lotText = lotNamer(state, product);
  const unit = (lotId: string) => product(state.lots.find(l => l.id === lotId)?.productId ?? '')?.unit ?? '';
  const res = checkPallets(state, draft, x.want, x.departed);
  const now = checkPallets(state, palletsDraftOf(x.last.pallets), x.want, x.departed);
  const blocked = x.tooMany || res.problems.length > 0;
  useEffect(() => { onBlocked(blocked); }, [blocked, onBlocked]);
  const lotIds = [...new Set([...x.want.keys(), ...draft.flatMap(p => p.r.map(r => r.lotId)).filter(Boolean)])];
  const vehicle = x.last.vehicleId ? (state.vehicles ?? []).find(v => v.id === x.last.vehicleId) : undefined;
  return <>
    <p className="fix-head">{order.customer} · uscita {x.n} · {x.reference}</p>
    <p className="form-help">Ora: pedane v{x.last.v}, {n(x.last.pallets.length)} {x.last.pallets.length === 1 ? 'pedana' : 'pedane'}{vehicle ? ` · ${vehicle.name}` : ''}{x.last.auto ? ' · proposte in automatico' : ''}. Salvando nasce la v{x.nextV}; le versioni di prima restano nello storico.</p>
    {now.problems.length > 0 && <p className="notice amber dispatch-note" role="status">Le pedane salvate non tornano con {x.departed ? 'i lotti partiti' : 'il carico confermato'}: riscrivile come sul foglio.</p>}
    {x.tooMany && <p className="confirm-error" role="alert">{LOADS_TOO_MANY_TEXT}</p>}
    {!x.tooMany && x.nextV >= 6 && <p className="notice amber dispatch-note" role="status">{LOADS_WARN_TEXT}</p>}
    <section className="lcp-confirm" aria-label="Pedane come sul foglio">
      <PalletsEditor id="pf" draft={draft} setDraft={setDraft} lotIds={lotIds} lotText={lotText}/>
      <div className="confirm-actions"><button type="button" className="button ghost small" onClick={() => setDraft(palletsDraftOf(x.last.pallets))}><RotateCcw size={16}/>Come salvate</button></div>
      <PalletSums sums={res.sums} lotText={lotText} unit={unit} departed={x.departed}/>
      {res.problems.map((p, i) => <p key={i} className="confirm-error" role="alert">{p}</p>)}
    </section>
    <PalletsHidden load={res.problems.length ? undefined : JSON.stringify({ pallets: res.pallets })} problem={x.tooMany ? LOADS_TOO_MANY_TEXT : res.problems[0]}/>
    <div className="form-grid">
      <Field label="Motivo della correzione" wide><textarea name="reason" required maxLength={300} placeholder="es. al rientro le pedane erano 3, non 2"/></Field>
    </div>
    <p className="form-help">{x.departed ? 'Mezzo, EPAL e autista restano quelli registrati alla partenza. Se cambia il numero delle pedane, ricordati di correggere il documento in TeamSystem.' : 'Mezzo, EPAL e autista restano quelli della conferma.'}</p>
  </>;
}

export function PalletsFixFields({ order, state, product, onBlocked, initialExit }: { order: Order; state: State; product: (id: string) => Product | undefined; onBlocked: (blocked: boolean) => void; initialExit?: number }) {
  const exits = palletsFixExits(order);
  // F8a: dall'avviso «Pedane dell'uscita n da aggiornare» la finestra parte da quell'uscita.
  const [exit, setExit] = useState(() => String(initialExit ?? exits.at(-1)?.n ?? ''));
  const x = exits.find(e => String(e.n) === exit) ?? exits.at(-1);
  const none = !x;
  // onBlocked è il setState della pagina (stabile): spento senza uscite, riacceso quando la finestra si chiude.
  useEffect(() => { if (none) onBlocked(true); }, [none, onBlocked]);
  useEffect(() => () => onBlocked(false), [onBlocked]);
  if (!x) return <p className="notice amber dispatch-note">Questo ordine non ha pedane confermate da correggere.</p>;
  return <div className="fx-window">
    {exits.length > 1 ? <Field label="Uscita"><select name="exit" value={String(x.n)} onChange={e => setExit(e.target.value)}>{exits.map(e => <option key={e.n} value={String(e.n)}>Uscita {e.n} · {e.reference}</option>)}</select></Field>
      : <input type="hidden" name="exit" value={String(x.n)}/>}
    <PalletsFixBody key={x.n} order={order} x={x} state={state} product={product} onBlocked={onBlocked}/>
  </div>;
}
