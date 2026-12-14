"use client";
/**
 * Finestra «Registra la partenza – Uscita n» (Carichi 7/9, Teo 11/12/2026: «da li si scarica il magazzino e segna la
 * partenza»). Il documento è quello emesso in TeamSystem, in sola lettura: senza documento, o con il pronto cambiato
 * dopo l'emissione, la finestra lo dice con il testo del server e non offre «Registra la partenza». Pedane, EPAL, mezzo e
 * autista sono già scritti (dispatchPrefill): si controllano e si confermano. Niente temperatura. Sopra «Registra la
 * partenza» un riepilogo in una riga (dispatchSummary), senza una finestra di conferma in più.
 * Campi non controllati (FormData): se il server rifiuta, quello che è scritto resta. Le regole stanno nel dominio.
 */
import { useEffect, useMemo, useState } from 'react';
import { CircleAlert, FileText } from 'lucide-react';
import type { Lot, Order, Product, State } from '../lib/domain';
import { confirmedLoadWarning, dispatchLines, dispatchPrefill, dispatchSummary, knownDrivers, vehicleAtpLine } from '../lib/dispatch-input';

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const dmy = (day: string) => day.split('-').reverse().join('/');
const signed = (v: number) => v < 0 ? `−${n(-v)}` : v > 0 ? `+${n(v)}` : '0';

export function DispatchForm({ order, state, today, product, lots, isAdmin, startCorrection, onBlocked, onIssue }: {
  order: Order; state: State; today: string; product: (id: string) => Product | undefined; lots: (id: string) => Lot | undefined; isAdmin: boolean;
  /** Aperta da «Correggi un’uscita»: si parte dalla correzione dell'ultima uscita, non dalla nuova (che può essere bloccata). */
  startCorrection?: boolean;
  /** La finestra dice se il pulsante «Registra la partenza» va tolto (nessun documento per la nuova uscita). */
  onBlocked: (blocked: boolean) => void;
  /** Amministrazione: apre «Documento emesso in TeamSystem» per quest'ordine. */
  onIssue?: () => void;
}) {
  const pre = useMemo(() => dispatchPrefill(state, order, today), [state, order, today]);
  const lines = dispatchLines(order);
  const [exit, setExit] = useState(() => (pre.correctionFirst || startCorrection) && pre.exits.length ? String(pre.exits.at(-1)!.n) : 'nuova');
  const correction = exit !== 'nuova';
  const blocked = !correction && !pre.doc;
  useEffect(() => { onBlocked(blocked); }, [blocked, onBlocked]);
  // Quantità e EPAL dal vivo, per gli avvisi (i campi restano non controllati).
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(lines.map(l => [l.lotId, l.quantity])));
  const [epal, setEpal] = useState({ out: pre.epalOut, in: 0 });
  const [pallets, setPallets] = useState<number | null>(pre.pallets);
  const [vehicleId, setVehicleId] = useState(pre.vehicleId ?? '');
  const vehicles = (state.vehicles ?? []).filter(v => v.active);
  const vehicle = vehicles.find(v => v.id === vehicleId);
  const unitOf = (lotId: string) => product(lots(lotId)?.productId ?? '')?.unit ?? '';
  const totals = (pick: (lotId: string) => number) => { const m = new Map<string, number>(); for (const l of lines) m.set(unitOf(l.lotId), (m.get(unitOf(l.lotId)) ?? 0) + pick(l.lotId)); return [...m].map(([u, q]) => `${n(q)} ${u}`.trim()).join(' + '); };
  const differs = lines.some(l => (qty[l.lotId] ?? 0) !== l.quantity);
  const customer = order.customerId ? (state.customers ?? []).find(c => c.id === order.customerId) : undefined;
  const balance = order.customerId ? state.epal?.[order.customerId] : undefined;
  const after = (balance?.balance ?? 0) + epal.out - epal.in;
  const who = customer?.name ?? order.customer;
  const drivers = knownDrivers(state);
  const withLoad = !correction && !pre.sharedWith;
  // Collaudo A+B (difetto 1): pedane o mezzo diversi da quelli confermati al carico = avviso (stesso testo dello storico).
  const loadWarning = withLoad ? confirmedLoadWarning(state, pre.confirmed, pallets, order.delivery === 'ritira' ? undefined : vehicleId || undefined) : '';

  return <div className="dispatch-form" onInput={e => {
    const t = e.target as HTMLInputElement;
    if (t.name?.startsWith('qty-')) setQty(prev => ({ ...prev, [t.name.slice(4)]: Number(t.value) || 0 }));
    if (t.name === 'pallets') setPallets(t.value.trim() === '' ? null : Number(t.value) || 0);
    if (t.name === 'epalOut' || t.name === 'epalIn') setEpal(prev => ({ ...prev, [t.name === 'epalOut' ? 'out' : 'in']: Number(t.value) || 0 }));
  }}>
    <p className="dispatch-head">{pre.headText}</p>
    {pre.exits.length > 0 && <label className="field"><span>Quale uscita</span><select name="exit" value={exit} onChange={e => setExit(e.target.value)}>
      <option value="nuova">Nuova uscita ({pre.nextN})</option>
      {pre.exits.map(x => <option key={x.n} value={String(x.n)}>Correzione dell’uscita {x.n} ({x.reference})</option>)}
    </select></label>}
    {correction ? <p className="notice amber dispatch-note">Correzione: cambia solo le quantità. Pedane, EPAL e mezzo restano quelli della prima registrazione.</p>
      : <fieldset className="dispatch-box">
        <legend>Documento di TeamSystem</legend>
        {pre.doc ? <p className="dispatch-doc"><span className="chip teal"><FileText aria-hidden="true"/>{pre.reference} · {pre.doc.kind === 'DDT' ? 'emesso' : 'emessa'} in TeamSystem</span></p>
          : <div className="notice amber" role="status"><CircleAlert aria-hidden="true"/><div><p>{pre.blocked!.text}</p>{isAdmin && onIssue && <div className="page-actions"><button type="button" className="button secondary small" onClick={onIssue}>Documento emesso in TeamSystem</button></div>}</div></div>}
        {pre.doc && pre.doc.date !== today && <p className="notice amber dispatch-note dispatch-docdate" role="status">{pre.doc.date.slice(0, 4) !== today.slice(0, 4)
          ? `Attenzione, cambia l’anno: il documento è del ${dmy(pre.doc.date)} e la merce parte oggi, ${dmy(today)}. Prima di partire chiedi all’amministrazione se il documento va rifatto con la data di oggi.`
          : `Il documento è del ${dmy(pre.doc.date)} e la merce parte oggi, ${dmy(today)}: controlla con l’amministrazione che la data del documento vada bene.`}</p>}
        {pre.doc && <p className="form-help">Il documento non si cambia qui: se è sbagliato, lo corregge l’amministrazione in TeamSystem.</p>}
      </fieldset>}
    {!blocked && <>
      <fieldset className="dispatch-box">
        <legend>Merce caricata</legend>
        {lines.map(l => { const lot = lots(l.lotId); const p = product(lot?.productId ?? ''); return <label key={l.lotId} className="field dispatch-line">
          <span>{p?.code ?? '—'} · {p?.name ?? 'Articolo'} · lotto {lot?.code ?? '—'}</span>
          <span className="dispatch-qty"><small>{order.prepared ? 'Pronto' : 'Residuo'} {n(l.quantity)}</small><span className="unit-input"><input name={'qty-' + l.lotId} type="number" min="0" max={l.quantity} step="1" defaultValue={l.quantity} required inputMode="numeric"/><span>{p?.unit}</span></span></span>
        </label>; })}
        <p className="dispatch-total">Totale {totals(id => qty[id] ?? 0)}{differs ? ` · pronto ${totals(id => lines.find(l => l.lotId === id)!.quantity)}` : ''}</p>
        <label className="field"><span>Motivo della differenza</span><input name="note" maxLength={300} placeholder="es. merce non caricata, richiesta del cliente"/><small>Obbligatorio se parte meno del pronto: resta nello storico dell’ordine. Rimetti al loro posto in cella, oggi stesso, i cartoni rimasti sulla pedana.</small></label>
        {differs && pre.doc && !correction && <p className="notice amber dispatch-note">Il documento dice {totals(id => lines.find(l => l.lotId === id)!.quantity)}: avvisa l’amministrazione per correggerlo in TeamSystem.</p>}
      </fieldset>
      {pre.sharedWith && !correction && <p className="notice dispatch-note">Lo stesso documento è già registrato con l’ordine {pre.sharedWith.slice(0, 8).toUpperCase()}: pedane, EPAL e mezzo sono già lì.</p>}
      {withLoad && <fieldset className="dispatch-box">
        <legend>Pedane ed EPAL</legend>
        <p className="form-help">{pre.confirmed ? '' : 'Dal piano: '}{pre.palletText}{pre.palletCountText ? ` · ${pre.palletCountText}` : ''}</p>
        <div className="dispatch-grid">
          <label className="field"><span>Pedane</span><span className="unit-input"><input name="pallets" type="number" min="0" max="99" step="1" defaultValue={pre.pallets} required inputMode="numeric" data-autofocus/><span>pedane</span></span></label>
          <label className="field"><span>EPAL consegnate</span><span className="unit-input"><input name="epalOut" type="number" min="0" max="999" step="1" defaultValue={pre.epalOut} required inputMode="numeric"/><span>EPAL</span></span></label>
          <label className="field"><span>EPAL rese</span><span className="unit-input"><input name="epalIn" type="number" min="0" max="999" step="1" defaultValue={0} inputMode="numeric"/><span>EPAL</span></span></label>
        </div>
        <p className="dispatch-balance" aria-live="polite">{!order.customerId ? 'Cliente non in anagrafica: il saldo EPAL non si aggiorna.'
          : !balance ? `${who}: saldo EPAL da avviare (manca il saldo iniziale firmato). Questa partenza conta ${signed(epal.out - epal.in)}.`
          : balance.balance >= 0 && after >= 0 ? `${who} ha ${n(balance.balance)} nostre EPAL: dopo questa partenza ${n(after)}.${balance.started ? '' : ' Saldo iniziale da registrare.'}`
          : `Saldo EPAL di ${who}: ${signed(balance.balance)} → ${signed(after)} dopo questa partenza (sotto zero = le dobbiamo noi).`}</p>
        <p className="form-help">Le EPAL rese di solito le riporta l’autista: se non le sai adesso lascia 0 e registrale al rientro con «EPAL rese».</p>
      </fieldset>}
      {withLoad && <fieldset className="dispatch-box">
        <legend>{order.delivery === 'ritira' ? 'Ritiro' : 'Mezzo e autista'}</legend>
        {order.delivery === 'ritira'
          ? <label className="field"><span>Targa del mezzo del cliente (facoltativa)</span><input name="plate" maxLength={12} autoCapitalize="characters" spellCheck={false} placeholder="es. AB123CD"/></label>
          : <div className="dispatch-grid two">
            <label className="field"><span>Mezzo</span><select name="vehicleId" value={vehicleId} onChange={e => setVehicleId(e.target.value)} required>
              <option value="">{vehicles.length ? 'Scegli il mezzo' : 'Nessun mezzo salvato'}</option>
              {vehicles.map(v => <option key={v.id} value={v.id}>{v.name} · {v.plate}</option>)}
            </select>{vehicle && (() => { const atp = vehicleAtpLine(vehicle, today); return <small className={'dispatch-atp ' + atp.tone}>{atp.text}</small>; })()}</label>
            <label className="field"><span>Autista</span><input name="driver" maxLength={60} list="dispatch-drivers" defaultValue={pre.driver ?? ''} placeholder="Nome dell’autista"/><datalist id="dispatch-drivers">{drivers.map(d => <option key={d} value={d}/>)}</datalist></label>
          </div>}
        {order.delivery === 'ritira' && <label className="field"><span>Autista (facoltativo)</span><input name="driver" maxLength={60} placeholder="Nome di chi ritira"/></label>}
        <label className="field dispatch-time"><span>Ora vera di partenza (facoltativa)</span><input name="time" type="time" step="60"/><small>Solo informazione: resta nello storico, non cambia il documento.</small></label>
      </fieldset>}
      {loadWarning && <p className="notice amber dispatch-note" role="status">{loadWarning}</p>}
      <label className="check-label"><input type="checkbox" required/>Confermo la partenza effettiva della merce indicata.</label>
      <p className="dispatch-summary" aria-live="polite">{dispatchSummary({
        goods: totals(id => qty[id] ?? 0),
        ...(correction ? { correctionOf: Number(exit) } : {}),
        ...(withLoad ? { pallets, pickup: order.delivery === 'ritira', ...(vehicle ? { vehicle: vehicle.name } : {}) } : {}),
        ...(pre.doc ? { doc: pre.doc } : {}),
      })}</p>
    </>}
  </div>;
}
