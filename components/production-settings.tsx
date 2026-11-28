"use client";
/** Configurazione → Produzione ed etichette: carico automatico, area di carico, dati comuni dell'etichetta. */
import { useState, type FormEvent } from 'react';
import { Check, PackageCheck } from 'lucide-react';
import { knownAreas, productionArea, type Settings, type State } from '../lib/domain';

type SettingsInput = Omit<Settings, 'labelPrint'> & { labelPrint?: 'automatica' | 'spenta' };

export default function ProductionSettings({ state, canEdit, disabled, onSave }: { state: State; canEdit: boolean; disabled: boolean; onSave: (settings: SettingsInput) => Promise<boolean> }) {
  const current = state.settings ?? {};
  const [autoLoad, setAutoLoad] = useState(current.autoLoad !== false);
  const [area, setArea] = useState(productionArea(state) ?? '');
  const [producer, setProducer] = useState(current.labelProducer ?? '');
  // Stampa automatica delle etichette (Teo, 28/11/2026): spenta di default, si accende solo dopo la prova finale a linea ferma.
  const [labelPrint, setLabelPrint] = useState(current.labelPrint === 'automatica');
  const [saving, setSaving] = useState(false);
  const areas = knownAreas(state);
  const dirty = autoLoad !== (current.autoLoad !== false) || area !== (productionArea(state) ?? '') || producer !== (current.labelProducer ?? '') || labelPrint !== (current.labelPrint === 'automatica');
  async function save(e: FormEvent) {
    e.preventDefault(); if (saving || !dirty) return;
    setSaving(true);
    try { await onSave({ autoLoad, ...(area.trim() ? { productionArea: area.trim() } : {}), labelProducer: producer, labelPrint: labelPrint ? 'automatica' : 'spenta' }); } finally { setSaving(false); }
  }
  return <section className="panel" style={{ margin: "0 0 24px" }} aria-labelledby="production-settings-title">
    <div className="panel-head"><div><h2 id="production-settings-title">Produzione ed etichette</h2><p>Valgono per tutte le lavorazioni. Lotto e scadenza si calcolano dalla data di produzione e dalla durata di ogni prodotto.</p></div></div>
    <form className="panel-body stack" onSubmit={save}>
      <fieldset className="stack" disabled={!canEdit || disabled || saving}>
        <label className="check-label"><input type="checkbox" checked={autoLoad} onChange={e => setAutoLoad(e.target.checked)}/>Carico automatico alla chiusura: i cartoni buoni (letti − scarti) entrano in magazzino quando la lavorazione viene chiusa, anche dal pulsante del contapezzi.</label>
        <label className="check-label"><input type="checkbox" checked={labelPrint} onChange={e => { if (e.target.checked && !confirm('Accendere la stampa automatica delle etichette?\n\nSolo dopo la prova finale a linea ferma con il ponte 1.4.1. Da quel momento, all’avvio di una lavorazione contata dal ponte e a ogni cambio di IDENT., l’etichetta parte da sola verso l’etichettatrice.')) return; setLabelPrint(e.target.checked); }}/>Stampa automatica delle etichette: all’avvio di una lavorazione contata dal ponte e a ogni cambio di IDENT. l’etichetta parte da sola verso l’etichettatrice (serve il ponte 1.4.1 in modalità automatica). Accendere solo dopo la prova finale a linea ferma; spegnendola, si ferma subito anche la lavorazione in corso.</label>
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
