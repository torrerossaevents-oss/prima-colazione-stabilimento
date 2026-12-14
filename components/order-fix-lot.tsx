"use client";
/**
 * «Lotto partito diverso» (scheda dell'ordine › Altro, solo amministrazione; flusso completo, pezzo F5b del progetto v4).
 * Dopo la partenza si scopre che è partito un altro lotto dello stesso articolo: si scelgono uscita, lotto scritto, lotto
 * partito davvero, quantità e motivo. Se l'uscita ha le pedane confermate, prima del salvataggio la finestra mostra la
 * versione nuova proposta (il lotto nuovo nelle pedane del vecchio, partendo dall'ultima: la stessa proposta che salva il
 * dominio). «Pedane diverse dal foglio» le fa riscrivere con le somme per lotto controllate dal vivo; somme sbagliate =
 * pulsante spento. Un solo salvataggio (order.fixShippedLot): senza pedane scritte il dominio salva la proposta
 * («proposte in automatico: controlla sul foglio»), con le pedane scritte salva quelle. Senza pedane la finestra è come
 * prima. Dopo il salvataggio il messaggio ricorda di correggere il documento in TeamSystem.
 * Calcoli in lib/dispatch-input.ts (fixLotPallets, checkPallets, fixAction); prove in tests/fix-lot-input.test.ts e
 * tests/ui/lotto-partito.mjs.
 */
import { useEffect, useState } from 'react';
import { Layers3, RotateCcw } from 'lucide-react';
import { docReference, type Order, type Product, type State } from '../lib/domain';
import { checkPallets, exitDocOf, exitLoad, fixLotPallets } from '../lib/dispatch-input';
import { palletsDraftOf, type LoadPalletDraft } from '../lib/load-confirm';
import { shipmentViews } from '../lib/shipments';
import { Field, lotNamer, PalletList, PalletsEditor, PalletsHidden, PalletSums } from './order-pallets-fix';

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const dmy = (d: string) => d.split('-').reverse().join('/');

export function FixLotFields({ order, state, product, onBlocked }: { order: Order; state: State; product: (id: string) => Product | undefined; onBlocked: (blocked: boolean) => void }) {
  const exits = shipmentViews(order);
  const [exit, setExit] = useState(() => String(exits.at(-1)?.n ?? ''));
  const sent = (exits.find(x => String(x.n) === exit)?.quantities ?? []).filter(q => q.quantity > 0);
  const [from, setFrom] = useState(sent[0]?.lotId ?? '');
  const fromId = sent.some(q => q.lotId === from) ? from : sent[0]?.lotId ?? '';
  const fromLot = state.lots.find(l => l.id === fromId);
  const unit = product(fromLot?.productId ?? '')?.unit ?? '';
  const choices = state.lots.filter(l => fromLot && l.productId === fromLot.productId && l.id !== fromId && l.quantity - l.blocked > 0).sort((a, b) => (a.expiry || '9999').localeCompare(b.expiry || '9999'));
  const max = sent.find(q => q.lotId === fromId)?.quantity ?? 0;
  const [to, setTo] = useState('');
  const toId = choices.some(l => l.id === to) ? to : choices[0]?.id ?? '';
  const [qty, setQty] = useState('');
  const quantity = /^\d{1,6}$/.test(qty.trim()) ? Number(qty) : 0;
  const lotText = lotNamer(state, product);
  const x = exitLoad(order, Number(exit));
  const doc = exitDocOf(order, Number(exit));
  // Pedane: proposta finché non si sceglie «Pedane diverse dal foglio»; la bozza a mano riparte con uscita e lotto scritto.
  const [manual, setManual] = useState<LoadPalletDraft[] | undefined>(undefined);
  const key = `${exit}|${fromId}`; const [draftKey, setDraftKey] = useState(key);
  if (draftKey !== key) { setDraftKey(key); setManual(undefined); }
  const p = x && toId && quantity >= 1 && quantity <= max ? fixLotPallets(order, x.n, fromId, toId, quantity) : undefined;
  const res = p && manual ? checkPallets(state, manual, p.want, true) : undefined;
  const blocked = Boolean(res?.problems.length);
  useEffect(() => { onBlocked(blocked); }, [blocked, onBlocked]);
  useEffect(() => () => onBlocked(false), [onBlocked]);
  const lotIds = p ? [...new Set([...p.want.keys(), ...(manual ?? []).flatMap(d => d.r.map(r => r.lotId)).filter(Boolean)])] : [];
  const unitOf = (lotId: string) => product(state.lots.find(l => l.id === lotId)?.productId ?? '')?.unit ?? '';
  return <div className="fx-window">
    <div className="form-grid">
      <Field label="Uscita" wide><select name="exit" value={exit} onChange={e => setExit(e.target.value)}>{exits.map(e => <option key={e.n} value={String(e.n)}>Uscita {e.n} · {e.reference}</option>)}</select></Field>
      <Field label="Lotto scritto nel documento" wide><select name="fromLotId" required value={fromId} onChange={e => setFrom(e.target.value)}>{sent.map(q => <option key={q.lotId} value={q.lotId}>{lotText(q.lotId).replace(' lotto ', ' · lotto ')} · partiti {n(q.quantity)} {unitOf(q.lotId)}</option>)}</select></Field>
      <Field label="Lotto partito davvero" wide>{choices.length ? <select name="toLotId" required value={toId} onChange={e => setTo(e.target.value)}>{choices.map(l => <option key={l.id} value={l.id}>L {l.code} · TMC {l.expiry ? dmy(l.expiry) : '—'} · {l.area} · {n(l.quantity - l.blocked)} in magazzino</option>)}</select> : <p className="form-help">Nessun altro lotto di questo articolo in magazzino.</p>}</Field>
      <Field label="Quantità" hint={`Al massimo ${n(max)} ${unit}.`}><span className="unit-input"><input name="quantity" type="number" min="1" max={max} step="1" required inputMode="numeric" value={qty} onChange={e => setQty(e.target.value)}/><span>{unit}</span></span></Field>
      <Field label="Responsabile"><input name="responsible" required maxLength={100}/></Field>
      <Field label="Motivo" wide><textarea name="reason" required maxLength={300}/></Field>
    </div>
    {x && <section className="lcp-confirm" aria-labelledby="fx-title">
      <div className="lcp-head">
        <h3 id="fx-title" className="lcp-title"><Layers3 size={18}/>Pedane dell’uscita {x.n}</h3>
        <p className="lcp-count">{p ? `v${x.nextV} · ${manual ? 'scritte dal foglio' : 'proposta'}` : `ora v${x.last.v}`}</p>
      </div>
      {!p ? <>
        <PalletList pallets={x.last.pallets} lotText={lotText}/>
        <p className="form-help">Scegli il lotto partito e la quantità: qui compare la versione nuova delle pedane, prima di salvare.</p>
      </> : !manual ? <>
        <PalletList pallets={p.proposal} lotText={lotText} changed={p.changed}/>
        <p className="form-help">Proposta: il lotto {state.lots.find(l => l.id === toId)?.code} va nelle pedane dove c’era il {fromLot?.code}, partendo dall’ultima. Controlla sul foglio.</p>
        {!p.proposalOk && <p className="notice amber dispatch-note" role="status">Le pedane proposte non tornano con i lotti partiti: scrivile come sul foglio.</p>}
        <div className="confirm-actions"><button type="button" className="button secondary small" onClick={() => setManual(palletsDraftOf(p.proposal))}><Layers3 size={16}/>Pedane diverse dal foglio</button></div>
      </> : <>
        <PalletsEditor id="fx" draft={manual} setDraft={setManual} lotIds={lotIds} lotText={lotText}/>
        <div className="confirm-actions"><button type="button" className="button ghost small" onClick={() => setManual(undefined)}><RotateCcw size={16}/>Come proposto</button></div>
        <PalletSums sums={res!.sums} lotText={lotText} unit={unitOf} departed/>
        {res!.problems.map((m, i) => <p key={i} className="confirm-error" role="alert">{m}</p>)}
      </>}
    </section>}
    {res && <PalletsHidden load={res.problems.length ? undefined : JSON.stringify({ pallets: res.pallets })} problem={res.problems[0]}/>}
    <p className="form-help">Il lotto scritto torna in magazzino, quello partito davvero esce: serve per il richiamo.{doc ? ` Dopo il salvataggio correggi anche il documento in TeamSystem (${docReference(doc)}): resta nell’elenco «Da correggere in TeamSystem».` : ''}</p>
  </div>;
}
