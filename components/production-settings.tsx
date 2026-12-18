"use client";
/** Configurazione → Produzione ed etichette: carico automatico, area di carico, dati comuni dell'etichetta. */
import { useState, type FormEvent } from 'react';
import { Check, PackageCheck } from 'lucide-react';
import { knownAreas, productionArea, type Settings, type State } from '../lib/domain';
import { confirmNow, switchOnWarning } from '../lib/label-line';

type SettingsInput = Omit<Settings, 'labelPrint' | 'labelResend'> & { labelPrint?: 'automatica' | 'spenta'; labelResend?: boolean };

/** Ponte collegato, dal heartbeat: versione e modalità dell'etichettatrice (null se non noti). */
export type BridgePrinterInfo = { version: string | null; printerMode: string | null } | null;

export default function ProductionSettings({ state, canEdit, disabled, bridge = null, serverTime = null, onSave, onLabelPrint, switchOnPending = false }: { state: State; canEdit: boolean; disabled: boolean; bridge?: BridgePrinterInfo; serverTime?: string | null; onSave: (settings: SettingsInput) => Promise<boolean>; onLabelPrint?: (on: boolean) => Promise<boolean>; switchOnPending?: boolean }) {
  const current = state.settings ?? {};
  const [autoLoad, setAutoLoad] = useState(current.autoLoad !== false);
  const [area, setArea] = useState(productionArea(state) ?? '');
  const [producer, setProducer] = useState(current.labelProducer ?? '');
  // Stampa automatica delle etichette (Teo, 28/11/2026): spenta di default, si accende solo dopo la prova finale a linea ferma.
  // Si salva subito, da sola: spegnerla ferma gli invii senza dover premere «Salva impostazioni» (revisione del PC reparto).
  const labelPrint = current.labelPrint === 'automatica';
  const [saving, setSaving] = useState(false);
  // Pronto: ponte sentito negli ultimi 2 minuti (altrimenti bridge è null), versione 1.4.3 o successiva, etichettatrice in automatica.
  const version = (bridge?.version ?? '').match(/^(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number);
  const bridgeReady = Boolean(version && (version[0] * 1e6 + version[1] * 1e3 + version[2] >= 1_004_003) && bridge?.printerMode === 'automatica');
  // Stato a parte per l'interruttore: spegnerlo resta possibile anche mentre si salvano le altre impostazioni.
  const [switching, setSwitching] = useState(false);
  async function setLabelPrint(on: boolean) {
    if (switching || (on && saving)) return;
    if (on) {
      const warn = bridgeReady ? '' : `\n\nATTENZIONE: il ponte collegato non è pronto per stampare (${!bridge ? 'nessun segnale negli ultimi 2 minuti' : `${bridge.version ? `versione ${bridge.version}` : 'versione non nota'}, etichettatrice ${bridge.printerMode ?? 'non configurata'}`}): le etichette non partirebbero, si stamperebbero da ZebraDesigner.`;
      // Lavorazione aperta con un invio ancora valido (L1, F17 aperta): riaccesa, il ponte può stampare lo stesso invio.
      // Ora del server dell'ultima lettura, se c'è, altrimenti del browser.
      const warning = switchOnWarning(state, confirmNow(serverTime, Date.now()));
      const open = warning ? `\n\n${warning}` : '';
      if (!confirm('Accendere la stampa automatica delle etichette?\n\nSolo dopo la prova finale a linea ferma con il ponte 1.4.3 in modalità automatica. Da quel momento, all’avvio di una lavorazione contata dal ponte e a ogni cambio di IDENT., l’etichetta parte da sola verso l’etichettatrice.' + open + warn)) return;
    }
    setSwitching(true);
    try { if (onLabelPrint) await onLabelPrint(on); else await onSave({ labelPrint: on ? 'automatica' : 'spenta' }); } finally { setSwitching(false); }
  }
  // G3-3 «Rimanda etichetta» (Teo, 11/12/2026): si pubblica spento e si accende solo dopo la prova con Teo a linea ferma.
  // Si salva subito, con uno stato suo: non blocca mai lo spegnimento della stampa automatica. Non si usa durante un'altra
  // operazione (act() la scarterebbe) né con modifiche non salvate qui sotto, che il salvataggio farebbe perdere.
  const labelResend = current.labelResend === true;
  const [resendSaving, setResendSaving] = useState(false);
  async function setLabelResend(on: boolean) {
    if (resendSaving || disabled || saving || dirty) return;
    if (on && !confirm('Accendere il pulsante «Rimanda etichetta» sulla Linea?\n\nSolo dopo la prova con Teo a linea ferma. Da quel momento chi lavora in linea può rimandare al ponte l’etichetta della lavorazione in corso, con gli stessi lotto, scadenza e IDENT.: il pulsante compare solo quando il ponte ha detto come è finito l’ultimo invio, mai mentre lo aspetta, lo riprova o lo sta mandando.')) return;
    setResendSaving(true);
    try { await onSave({ labelResend: on }); } finally { setResendSaving(false); }
  }
  const areas = knownAreas(state);
  const dirty = autoLoad !== (current.autoLoad !== false) || area !== (productionArea(state) ?? '') || producer !== (current.labelProducer ?? '') ;
  async function save(e: FormEvent) {
    e.preventDefault(); if (saving || !dirty) return;
    setSaving(true);
    try { await onSave({ autoLoad, ...(area.trim() ? { productionArea: area.trim() } : {}), labelProducer: producer }); } finally { setSaving(false); }
  }
  return <section className="panel" style={{ margin: "0 0 24px" }} aria-labelledby="production-settings-title">
    <div className="panel-head"><div><h2 id="production-settings-title">Produzione ed etichette</h2><p>Valgono per tutte le lavorazioni. Lotto e scadenza si calcolano dalla data di produzione e dalla durata di ogni prodotto.</p></div></div>
    <form className="panel-body stack" onSubmit={save}>
      {/* Fuori dal gruppo disattivato: spegnere la stampa automatica resta possibile anche con un'altra operazione in corso. */}
      <label className="check-label"><input type="checkbox" checked={labelPrint} disabled={!canEdit || switching || ((disabled || saving) && !labelPrint)} onChange={e => void setLabelPrint(e.target.checked)}/>Stampa automatica delle etichette (si salva subito): all’avvio di una lavorazione contata dal ponte e a ogni cambio di IDENT. l’etichetta parte da sola verso l’etichettatrice (serve il ponte 1.4.3 in modalità automatica). Accendere solo dopo la prova finale a linea ferma; spegnendola, si fermano subito gli invii anche della lavorazione in corso.{labelPrint && !bridgeReady ? ' Attenzione: il ponte collegato non risulta pronto per stampare, le etichette vanno stampate da ZebraDesigner.' : ''}</label>
      {/* Accensione senza risposta del server: non si sa se è salvata, lo dice la verifica della ricevuta. */}
      {switchOnPending && !labelPrint && <p className="form-help" role="status">Accensione da verificare: usa «Verifica sul server» nel riquadro arancione in alto.</p>}
      <label className="check-label"><input type="checkbox" checked={labelResend} disabled={!canEdit || resendSaving || disabled || saving || dirty} onChange={e => void setLabelResend(e.target.checked)}/>Pulsante «Rimanda etichetta» sulla Linea (si salva subito; spento finché non lo provate con Teo a linea ferma){canEdit && dirty ? ': prima salva le modifiche qui sotto.' : ''}</label>
      <fieldset className="stack" disabled={!canEdit || disabled || saving}>
        <label className="check-label"><input type="checkbox" checked={autoLoad} onChange={e => setAutoLoad(e.target.checked)}/>Carico automatico alla chiusura: i cartoni buoni (letti − scarti) entrano in magazzino quando la lavorazione viene chiusa, anche dal pulsante del contapezzi.</label>
        <div className="form-grid">
          <label className="field"><span>Area di carico della produzione</span><input value={area} list="production-areas" maxLength={60} onChange={e => setArea(e.target.value)} required={autoLoad} placeholder="Scegli dove entra la produzione"/><datalist id="production-areas">{areas.map(a => <option key={a} value={a}/>)}</datalist><small>{area.trim() ? '' : 'Obbligatoria per il carico automatico. '}Fino a tre aree in tutto. Ora: {areas.length ? areas.join(', ') : 'nessuna'}.</small></label>
          <label className="field span-2"><span>Produttore e indirizzo in etichetta</span><input value={producer} maxLength={300} onChange={e => setProducer(e.target.value)} placeholder="Ragione sociale e indirizzo dello stabilimento"/></label>
        </div>
      </fieldset>
      {canEdit ? <div className="page-actions"><button className="button primary" type="submit" disabled={!dirty || disabled || saving}><Check size={16}/>{saving ? 'Salvataggio…' : 'Salva impostazioni'}</button>{dirty && <span className="dirty-note">Modifiche non salvate</span>}</div>
        : <p className="form-help"><PackageCheck size={15} aria-hidden="true"/> Le impostazioni sono gestite dall’amministrazione.</p>}
    </form>
  </section>;
}
