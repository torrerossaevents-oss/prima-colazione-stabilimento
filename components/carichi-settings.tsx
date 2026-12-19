"use client";
/**
 * Configurazione › Carichi e documenti (pezzo 4 dei carichi, 11/12/2026): mezzi con targa, posti e ATP; impostazioni dei
 * carichi con gli interruttori (spenti di base; «Prezzo a TeamSystem» solo dopo il Test con Teo, PR H, G4); spazio dei dati operativi con la valvola dei giorni.
 * Solo l'amministrazione modifica; il laboratorio vede tutto in sola lettura. Nessuna richiesta propria: le operazioni
 * passano da onAction (in prova restano nel browser) e il peso arriva con la lettura che c'è già.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Check, CircleAlert, Pencil, Plus, X } from 'lucide-react';
import { DOC_KIND_NAMES, HOT_ORDER_DAYS_DEFAULT, hotOrderDaysOf, type Action, type State, type Vehicle } from '../lib/domain';
import { lockScroll } from '../lib/scroll-lock';
import { TRUCK_TEXT } from '../lib/truck-plan';
import { palletsOn, palletSwitchVisible } from '../lib/pallets';
import { birthBlocked } from '../lib/pallets-birth';
import { PEDANE } from '../lib/pedane-parole';
import { atpChip, carichiSettingsChanges, carichiSettingsDraft, centsFromEuro, EMPTY_VEHICLE, FOOT_NOTES_BASE, HOT_DAY_CHOICES, stateLevel, stateText, TRANSPORT_REASON_BASE, vehicleDraftOf, vehicleInputFromDraft, type CarichiDraft, type VehicleDraft } from '../lib/vehicles-view';
import { ordseqSegnaposto } from '../lib/teamsystem-ordseq';

function Field({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: ReactNode }) {
  return <label className={'field' + (wide ? ' span-2' : '')}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export default function CarichiSettings({ state, today, canEdit, canPallets = false, askPallets = false, disabled, busy, trial, stateBytes, saveError, onClearError, onAction }: {
  state: State; today: string; canEdit: boolean; disabled: boolean; busy: boolean; trial: boolean;
  /** Pedane (P1): solo l'amministrazione accende e spegne l'interruttore (pallet.config). */
  canPallets?: boolean;
  /** Indirizzo aperto con #pedane: a spento mostra il riquadro delle pedane all'amministrazione. */
  askPallets?: boolean;
  /** Peso dello stato operativo dall'ultima lettura (null in prova o prima della lettura). */
  stateBytes: number | null;
  /** Errore dell'ultima operazione: la finestra del mezzo copre l'avviso in cima alla pagina, quindi lo ripete. */
  saveError?: string; onClearError?: () => void;
  onAction: (action: Action, message: string) => Promise<boolean>;
}) {
  const lock = busy || disabled;
  /** Pedane (P1): accendere chiede conferma (dopo non si torna alla versione di prima); spegnere no, non si perde niente. */
  async function switchPallets(on: boolean) {
    if (on && !window.confirm(PEDANE.switchConfirm)) return;
    await onAction({ type: 'pallet.config', on }, PEDANE.switchSaved(on));
  }
  const vehicles = [...(state.vehicles ?? [])].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'it', { numeric: true }));

  // ----- Mezzi: finestra con una bozza, un solo salvataggio.
  const [dialog, setDialog] = useState<{ id?: string } | null>(null);
  const [draft, setDraft] = useState<VehicleDraft>(EMPTY_VEHICLE);
  const [start, setStart] = useState<VehicleDraft>(EMPTY_VEHICLE);
  const dialogRef = useRef<HTMLElement>(null);
  const editing = dialog?.id ? (state.vehicles ?? []).find(v => v.id === dialog.id) : undefined;
  const vehicleDirty = Boolean(dialog && JSON.stringify(draft) !== JSON.stringify(start));
  function openVehicle(v?: Vehicle) { onClearError?.(); const d = v ? vehicleDraftOf(v) : EMPTY_VEHICLE; setDraft(d); setStart(d); setDialog({ id: v?.id }); }
  function closeVehicle() { if (busy) return; if (vehicleDirty && !confirm('Chiudere senza salvare il mezzo?')) return; onClearError?.(); setDialog(null); }
  const closeRef = useRef(closeVehicle);
  useEffect(() => { closeRef.current = closeVehicle; });
  useEffect(() => {
    if (!dialog) return;
    const before = document.activeElement as HTMLElement | null;
    const el = dialogRef.current;
    (el?.querySelector<HTMLElement>('[data-autofocus]') ?? el)?.focus();
    const focusable = () => Array.from(el?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])') ?? []).filter(x => !x.closest('fieldset:disabled'));
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { if (!document.querySelector('.palette')) closeRef.current(); return; }
      if (e.key !== 'Tab' || !el) return;
      const items = focusable(); if (!items.length) { e.preventDefault(); el.focus(); return; }
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', key);
    const unlock = lockScroll();
    return () => { document.removeEventListener('keydown', key); unlock(); before?.focus(); };
  }, [dialog?.id, Boolean(dialog)]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = (key: Exclude<keyof VehicleDraft, 'across' | 'lift'>, value: string) => setDraft(d => ({ ...d, [key]: value }));
  async function saveVehicle(e: FormEvent) {
    e.preventDefault(); if (lock || !dialog) return;
    const vehicle = vehicleInputFromDraft(draft);
    const action: Action = editing ? { type: 'vehicle.update', vehicleId: editing.id, vehicle } : { type: 'vehicle.add', vehicle };
    if (await onAction(action, editing ? `Mezzo ${vehicle.name} aggiornato` : `Mezzo ${vehicle.name} aggiunto`)) setDialog(null);
  }
  async function toggleVehicle(v: Vehicle) {
    if (lock) return;
    if (!confirm(v.active ? `Disattivare il mezzo ${v.name} · ${v.plate}? Non compare più nei carichi; i dati restano e si può riattivare.` : `Riattivare il mezzo ${v.name} · ${v.plate}? Torna nei carichi.`)) return;
    await onAction({ type: 'vehicle.active', vehicleId: v.id, active: !v.active }, v.active ? `Mezzo ${v.name} disattivato` : `Mezzo ${v.name} riattivato`);
  }

  // ----- Impostazioni e giorni: una bozza; si salva una sola carichi.update con le sole chiavi cambiate.
  const hotDays = hotOrderDaysOf(state);
  // Riporto al prossimo ordine (PR F, F16), prezzo a TeamSystem (PR H, G4) e file ORDSEQ (F12): interruttori in più nella stessa bozza, spenti di base.
  type Draft = CarichiDraft & { carryEnabled: boolean; tsPriceEnabled: boolean; ordseqEnabled: boolean };
  const saved: Draft = { ...carichiSettingsDraft(state.carichi, hotDays), carryEnabled: state.carichi?.carryEnabled === true, tsPriceEnabled: state.carichi?.tsPriceEnabled === true, ordseqEnabled: state.carichi?.ordseqEnabled === true };
  const savedKey = JSON.stringify(saved);
  const [form, setForm] = useState<Draft>(saved);
  const [formStart, setFormStart] = useState(savedKey);
  const [resync, setResync] = useState(false);
  // Il salvato è cambiato (un nostro salvataggio, un'altra postazione, la prova): la bozza riparte da lì se non ha modifiche.
  const untouched = JSON.stringify(form) === formStart;
  // Stato che segue le props durante il disegno (come consiglia React), senza un effetto in più.
  if (savedKey !== formStart && (untouched || resync)) { setForm(JSON.parse(savedKey) as Draft); setFormStart(savedKey); setResync(false); }
  let changes: ReturnType<typeof carichiSettingsChanges> = {};
  let epalError = '';
  try { centsFromEuro(form.epalValue); changes = { ...carichiSettingsChanges(form, state.carichi, hotDays), ...(form.carryEnabled !== saved.carryEnabled ? { carryEnabled: form.carryEnabled } : {}), ...(form.tsPriceEnabled !== saved.tsPriceEnabled ? { tsPriceEnabled: form.tsPriceEnabled } : {}), ...(form.ordseqEnabled !== saved.ordseqEnabled ? { ordseqEnabled: form.ordseqEnabled } : {}) }; } catch (err) { epalError = err instanceof Error ? err.message : 'Valore non valido.'; }
  const settingsDirty = Boolean(epalError) || Object.keys(changes).length > 0;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setForm(f => ({ ...f, [key]: value }));
  async function saveSettings(e: FormEvent) {
    e.preventDefault(); if (lock || epalError || !Object.keys(changes).length) return;
    if (await onAction({ type: 'carichi.update', settings: changes }, 'Impostazioni dei carichi salvate')) setResync(true);
  }

  const level = stateBytes === null ? 'ok' : stateLevel(stateBytes);
  const used = stateBytes === null ? 0 : Math.min(100, Math.round(stateBytes / 20_000));

  return <section className="panel carichi-settings" style={{ margin: '0 0 24px' }} aria-labelledby="carichi-settings-title">
    <div className="panel-head"><div><h2 id="carichi-settings-title">Carichi e documenti</h2><p>Mezzi, dati dei documenti di trasporto e spazio dei dati. Servono alla schermata Carichi, alle stampe e alla partenza.</p></div></div>
    <div className="panel-body carichi-settings-body">
      <section className="form-section" aria-labelledby="veh-title">
        <div className="form-section-head"><h3 id="veh-title">Mezzi</h3><p>Un mezzo si disattiva, non si cancella: i documenti di allora restano uguali.</p></div>
        <div className="form-section-body stack">
          {vehicles.length ? <div className="table-wrap"><table className="data-table veh-table">
            <thead><tr><th>Nome</th><th>Targa</th><th className="num">Posti pedana</th><th>ATP</th><th>Stato</th>{canEdit && <th><span className="sr-only">Azioni</span></th>}</tr></thead>
            <tbody>{vehicles.map(v => { const chip = atpChip(v, today); return <tr key={v.id} className={v.active ? '' : 'veh-off'}>
              <td data-label="Nome">{v.name}{v.note && <span className="cell-sub">{v.note}</span>}</td>
              <td data-label="Targa" className="veh-plate">{v.plate}</td>
              <td data-label="Posti pedana" className="num">{v.slots} {v.slots === 1 ? 'posto' : 'posti'}</td>
              <td data-label="ATP"><span className={'chip ' + chip.tone}>{chip.text}</span>{v.atpNumber && <span className="cell-sub">Attestato {v.atpNumber}</span>}</td>
              <td data-label="Stato"><span className={'chip plain ' + (!v.active ? 'gray' : chip.tone === 'red' ? 'amber' : 'green')}>{!v.active ? 'Disattivato' : chip.tone === 'red' ? 'Attivo, ma non parte' : 'Attivo'}</span></td>
              {canEdit && <td className="veh-actions"><button type="button" className="button ghost small" disabled={lock} onClick={() => openVehicle(v)} aria-label={`Modifica ${v.name}`}><Pencil size={15}/>Modifica</button><button type="button" className="button ghost small" disabled={lock} onClick={() => void toggleVehicle(v)}>{v.active ? 'Disattiva' : 'Riattiva'}</button></td>}
            </tr>; })}</tbody>
          </table></div> : <p className="veh-empty">Nessun mezzo salvato. Aggiungi targa, posti pedana e scadenza dell’ATP: servono per la schermata Carichi e per la partenza.</p>}
          {canEdit && <div className="page-actions"><button type="button" className="button secondary" disabled={lock} onClick={() => openVehicle()}><Plus size={16}/>Aggiungi un mezzo</button></div>}
        </div>
      </section>
      {/* Pedane (P1, 15/12/2026): solo l'interruttore, spento di base; si salva subito, fuori dal modulo dei carichi.
          A spento non si vede (Configurazione come f585c06), salvo con #pedane nell'indirizzo: palletSwitchVisible. */}
      {palletSwitchVisible(state, { asked: askPallets, canPallets }) && <section className="form-section" aria-labelledby="pedane-switch-title">
        <div className="form-section-head"><h3 id="pedane-switch-title">{PEDANE.switchLabel}</h3><p id="pedane-switch-help">{PEDANE.switchHelp}</p></div>
        <div className="form-section-body stack">
          {birthBlocked(state) && <p className="form-help" role="alert" data-testid="pedane-senza-area">{birthBlocked(state)}</p>}
          <label className="check-label"><input type="checkbox" role="switch" checked={palletsOn(state)} disabled={!canPallets || lock} aria-describedby="pedane-switch-help" onChange={e => void switchPallets(e.target.checked)}/>{PEDANE.switchLabel}: {palletsOn(state) ? PEDANE.switchOn : PEDANE.switchOff}</label>
        </div>
      </section>}

      <form onSubmit={saveSettings} className="carichi-settings-form" autoComplete="off">
        <fieldset className="carichi-settings-fields" disabled={!canEdit || lock}>
          <section className="form-section" aria-labelledby="carichi-settings-docs">
            <div className="form-section-head"><h3 id="carichi-settings-docs">Impostazioni dei carichi</h3><p>Vanno sulle stampe e nel file per TeamSystem. Un campo vuoto usa il testo di base.</p></div>
            <div className="form-section-body form-grid">
              <fieldset className="field segmented-field span-2"><legend>Documento per chi ritira</legend>
                <div className="segmented two" role="radiogroup" aria-label="Documento per chi ritira">{(['DDT', 'FA'] as const).map(k => <label key={k} className={form.pickupKind === k ? 'active' : ''}><input type="radio" name="carichi-pickup" checked={form.pickupKind === k} onChange={() => set('pickupKind', k)}/>{DOC_KIND_NAMES[k]}</label>)}</div>
              </fieldset>
              <Field label="Causale del trasporto"><input value={form.transportReason} maxLength={60} placeholder={TRANSPORT_REASON_BASE} onChange={e => set('transportReason', e.target.value)}/></Field>
              <Field label="Valore di un’EPAL (euro)" hint={epalError || undefined}><input value={form.epalValue} maxLength={12} inputMode="decimal" placeholder="10,97" aria-invalid={epalError ? true : undefined} onChange={e => set('epalValue', e.target.value)}/></Field>
              <Field label="Note in fondo alla bolla" wide><textarea rows={2} value={form.footNotes} maxLength={300} placeholder={FOOT_NOTES_BASE} onChange={e => set('footNotes', e.target.value)}/></Field>
              <Field label="Da quando tutte le uscite passano dal gestionale" hint="Lo dice la stampa del richiamo. Vuoto = non ancora."><input type="date" value={form.fullTraceSince} max={today} onChange={e => set('fullTraceSince', e.target.value)}/></Field>
              <div className="span-2 carichi-settings-switches">
                <div className="switch-item">
                  <label className="check-label"><input type="checkbox" role="switch" checked={form.bolseqEnabled} onChange={e => set('bolseqEnabled', e.target.checked)} aria-describedby="carichi-bolseq-help"/>File per TeamSystem (BOLSEQ), in prova</label>
                  <p id="carichi-bolseq-help" className="form-help">Accendilo solo dopo che la prova di importazione in TeamSystem (con «Test» = Sì) è andata bene.</p>
                </div>
                <div className="switch-item">
                  <label className="check-label"><input type="checkbox" role="switch" checked={form.tsCustomerCode} onChange={e => set('tsCustomerCode', e.target.checked)} aria-describedby="carichi-tscode-help"/>Codici dei clienti uguali a TeamSystem (il file scrive il codice cliente)</label>
                  <p id="carichi-tscode-help" className="form-help">Vale anche per la scheda da copiare a mano: accendilo quando hai controllato che il codice di ogni cliente nel gestionale è lo stesso di TeamSystem, poi premi «Salva le impostazioni».</p>
                </div>
                <div className="switch-item">
                  <label className="check-label"><input type="checkbox" role="switch" checked={form.autoUnload} onChange={e => set('autoUnload', e.target.checked)} aria-describedby="carichi-autounload-help"/>Scarico automatico al numero del documento, in prova</label>
                  <p id="carichi-autounload-help" className="form-help">Acceso: quando l’amministrazione salva il numero del documento, il magazzino scende da solo per gli ordini con il carico confermato. Spento: la partenza si registra a mano, come prima.</p>
                </div>
                <div className="switch-item">
                  <label className="check-label"><input type="checkbox" role="switch" checked={form.carryEnabled} onChange={e => set('carryEnabled', e.target.checked)} aria-describedby="carichi-carry-help"/>Riporti al prossimo ordine</label>
                  <p id="carichi-carry-help" className="form-help">Acceso, quando arriva un ordine la parte ancora da produrre si può mettere da parte: entra da sola nel prossimo ordine del cliente, con il prezzo di allora, e non va mai sul documento. Accendilo dopo le prove finali.</p>
                </div>
                <div className="switch-item">
                  <label className="check-label"><input type="checkbox" role="switch" checked={form.tsPriceEnabled} onChange={e => set('tsPriceEnabled', e.target.checked)} aria-describedby="carichi-tsprice-help"/>Prezzo a TeamSystem</label>
                  <p id="carichi-tsprice-help" className="form-help">Solo dopo la prova in TeamSystem: prezzo di listino, cliente con sconto, riga di un altro ordine. Spento, nel file per TeamSystem il prezzo è 0 e TeamSystem mette quello del suo listino. Acceso, il file porta il prezzo del gestionale.</p>
                </div>
                <div className="switch-item">
                  <label className="check-label"><input type="checkbox" role="switch" checked={form.ordseqEnabled} onChange={e => set('ordseqEnabled', e.target.checked)} aria-describedby="carichi-ordseq-help"/>File degli ordini per TeamSystem (ORDSEQ), in prova</label>
                  <p id="carichi-ordseq-help" className="form-help">Solo dopo la prova in TeamSystem (importazione con «Test» = Sì, poi «Evasione ordini clienti»). Spento, non si scarica nessun file degli ordini. Acceso, nella finestra TeamSystem c’è il pulsante, solo per i carichi confermati dal magazzino. Il codice del cliente va nel file solo con «Codici dei clienti uguali a TeamSystem» acceso: spento, ogni documento resta fuori dal file.</p>
                  {form.ordseqEnabled && ordseqSegnaposto() && <p className="notice amber carichi-ordseq-segnaposto"><CircleAlert size={19} aria-hidden="true"/><span>{ordseqSegnaposto()}</span></p>}
                </div>
              </div>
            </div>
          </section>
          <section className="form-section" aria-labelledby="carichi-settings-space">
            <div className="form-section-head"><h3 id="carichi-settings-space">Spazio dei dati operativi</h3><p>Lo stato operativo ha un limite di 2 MB.</p></div>
            <div className="form-section-body stack">
              {trial ? <p className="carichi-settings-space">In prova lo spazio non si misura.</p>
                : stateBytes === null ? <p className="carichi-settings-space">Lo spazio si misura alla prossima lettura dei dati.</p>
                : <div className="carichi-settings-space"><span className={'meter carichi-settings-meter' + (level === 'ok' ? '' : ' ' + level)} role="meter" aria-label="Spazio dei dati operativi" aria-valuemin={0} aria-valuemax={2_000_000} aria-valuenow={stateBytes} aria-valuetext={stateText(stateBytes)}><span style={{ width: used + '%' }}/></span><span>{stateText(stateBytes)}{level === 'ok' ? '' : level === 'warn' ? ': riduci i giorni qui sotto.' : ': riduci subito i giorni qui sotto.'}</span></div>}
              <Field label="Ordini chiusi tenuti a portata di mano" hint="Gli ordini chiusi più vecchi vanno nell’archivio: si trovano lo stesso con la ricerca. Sopra 1,8 MB il gestionale archivia da solo quelli di più di 7 giorni (se non basta 3, poi 1)."><select value={form.hotOrderDays} onChange={e => set('hotOrderDays', Number(e.target.value))}>{HOT_DAY_CHOICES.map(d => <option key={d} value={d}>{d} giorni{d === HOT_ORDER_DAYS_DEFAULT ? ' (base)' : ''}</option>)}</select></Field>
            </div>
          </section>
        </fieldset>
        {canEdit ? <div className="page-actions carichi-settings-actions"><button className="button primary" type="submit" disabled={!settingsDirty || Boolean(epalError) || lock}><Check size={16}/>{busy ? 'Salvataggio…' : 'Salva le impostazioni'}</button>{settingsDirty && <span className="dirty-note">Modifiche non salvate</span>}</div>
          : <p className="form-help carichi-settings-readonly">Le impostazioni dei carichi sono gestite dall’amministrazione.</p>}
      </form>
    </div>

    {dialog && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeVehicle(); }}><section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="veh-dialog-title" className="modal veh-modal">
      <header><div><h2 id="veh-dialog-title">{editing ? 'Modifica mezzo' : 'Nuovo mezzo'}</h2><p>{editing ? `${editing.name} · ${editing.plate}` : 'Nome, targa e posti pedana sono obbligatori.'}</p></div><button type="button" className="modal-close" onClick={closeVehicle} disabled={busy} aria-label="Chiudi la finestra del mezzo"><X size={20}/></button></header>
      <form onSubmit={saveVehicle} autoComplete="off">
        <div className="panel-body stack">
          {saveError && <div className="alert-error" role="alert"><CircleAlert size={19} aria-hidden="true"/><span>{saveError}</span></div>}
          <fieldset className="form-grid veh-fields" disabled={lock}>
            <Field label="Nome" wide><input data-autofocus value={draft.name} maxLength={40} required placeholder="Es. Furgone 1" onChange={e => change('name', e.target.value)}/></Field>
            <Field label="Targa" hint="Maiuscole, senza spazi"><input value={draft.plate} maxLength={14} required spellCheck={false} autoCapitalize="characters" onChange={e => change('plate', e.target.value.toUpperCase())}/></Field>
            <Field label="Posti pedana EPAL"><input type="number" value={draft.slots} min={1} max={40} step={1} required inputMode="numeric" onChange={e => change('slots', e.target.value)}/></Field>
            {/* M8 (ricontrollo 89b, s3): a pedane spente la finestra è quella di f585c06; i valori già salvati restano nella bozza. */}
            {palletsOn(state) && <>
              <Field label={TRUCK_TEXT.acrossLabel} hint={TRUCK_TEXT.acrossHelp}><select value={draft.across ?? '2'} onChange={e => setDraft(d => ({ ...d, across: e.target.value === '3' ? '3' : '2' }))}><option value="2">2</option><option value="3">3</option></select></Field>
              <Field label={TRUCK_TEXT.liftLabel}><select value={draft.lift ? 'si' : 'no'} onChange={e => setDraft(d => ({ ...d, lift: e.target.value === 'si' }))}><option value="no">No</option><option value="si">Sì</option></select></Field>
            </>}
            <Field label="Classe ATP" hint="La sigla dell’attestato, di solito FRC."><input value={draft.atpClass} maxLength={4} spellCheck={false} onChange={e => change('atpClass', e.target.value.toUpperCase())}/></Field>
            <Field label="Numero dell’attestato"><input value={draft.atpNumber} maxLength={40} spellCheck={false} onChange={e => change('atpNumber', e.target.value)}/></Field>
            <Field label="Scadenza ATP" hint="Mese e anno, come sulla targhetta del mezzo."><input type="month" value={draft.atpExpiry} onChange={e => change('atpExpiry', e.target.value)}/></Field>
            <Field label="Note" wide><textarea rows={2} value={draft.note} maxLength={300} onChange={e => change('note', e.target.value)}/></Field>
          </fieldset>
        </div>
        <footer>{vehicleDirty && <span className="dirty-note">Modifiche non salvate</span>}<button type="button" className="button secondary" onClick={closeVehicle} disabled={busy}>Indietro</button><button type="submit" className="button primary" disabled={lock}>{busy ? 'Salvataggio…' : 'Salva il mezzo'}</button></footer>
      </form>
    </section></div>}
  </section>;
}
