"use client";
/**
 * Configurazione → Modelli di etichetta (decisioni di Teo del 28/11/2026, docs/ETICHETTE-ZEBRA.md).
 * L'amministrazione importa il catalogo preparato sul PC del reparto (solo riferimenti e impronte, mai il testo ZPL)
 * e vede qui gli avvisi da correggere. La stampa automatica resta spenta finché non si accende dopo la prova finale.
 */
import { useState, type ChangeEvent } from 'react';
import { FileUp, Tags } from 'lucide-react';
import { cleanLabels, LABEL_STATUSES, type LabelStatus, type LabelTemplate, type State } from '../lib/domain';

const statusNames: Record<LabelStatus, string> = { ok: 'ok', avviso: 'con avviso', bloccata: 'bloccati', manca: 'mancanti' };

export default function LabelCatalog({ state, canEdit, disabled, trial = false, onImport }: { state: State; canEdit: boolean; disabled: boolean; trial?: boolean; onImport: (labels: LabelTemplate[]) => Promise<boolean> }) {
  const labels = state.labels ?? [];
  const [draft, setDraft] = useState<{ name: string; labels: LabelTemplate[] } | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const count = (list: LabelTemplate[], s: LabelStatus) => list.filter(l => l.status === s).length;
  const summary = (list: LabelTemplate[]) => LABEL_STATUSES.map(s => `${count(list, s)} ${statusNames[s]}`).join(', ');
  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = ''; setError(''); setDraft(null);
    if (!file) return;
    if (file.size > 1_000_000) { setError('File troppo grande per un catalogo di etichette.'); return; }
    try {
      const data = JSON.parse(await file.text()) as { etichette?: unknown } | unknown[];
      const list = Array.isArray(data) ? data : (data as { etichette?: unknown }).etichette;
      if (!Array.isArray(list)) throw new Error('Il file non contiene l’elenco «etichette».');
      // Stesse regole del server già nell'anteprima: una riga non valida si segnala qui, senza far cadere la pagina.
      setDraft({ name: file.name, labels: cleanLabels(list) });
    } catch (err) { setError(err instanceof Error ? err.message : 'File non leggibile.'); }
  }
  async function confirm() {
    if (!draft || saving) return;
    setSaving(true);
    try { if (await onImport(draft.labels)) setDraft(null); } finally { setSaving(false); }
  }
  const issues = labels.filter(l => l.status !== 'ok');
  return <section className="panel" style={{ margin: '0 0 24px' }} aria-labelledby="label-catalog-title">
    <div className="panel-head"><div><h2 id="label-catalog-title">Modelli di etichetta</h2><p>Catalogo delle etichette di ZebraDesigner che stanno sul PC del reparto. Qui ci sono solo nomi e impronte: i modelli non lasciano quel PC.</p></div></div>
    <div className="panel-body stack">
      <p>{labels.length ? `${labels.length} modelli: ${summary(labels)}.` : 'Nessun catalogo importato.'} Stampa automatica: {state.settings?.labelPrint === 'automatica' ? 'accesa' : 'spenta'}{state.settings?.labelPrint === 'automatica' ? '.' : ' (si accende solo dopo la prova finale a linea ferma).'}</p>
      {trial && <p>In modalità prova il catalogo delle etichette non si importa: i nomi dei modelli restano solo nell’archivio vero.</p>}
      {canEdit && !trial && <div className="page-actions"><label className="button"><FileUp size={16}/>Scegli il file del catalogo<input type="file" accept=".json,application/json" hidden disabled={disabled || saving} onChange={pick}/></label></div>}
      {error && <div role="alert" className="alert-error">{error}</div>}
      {draft && !trial && <div className="notice"><Tags size={20}/><div><b>{draft.name}</b><p>{draft.labels.length} modelli: {summary(draft.labels)}. Il catalogo attuale viene sostituito; le lavorazioni già avviate tengono la loro etichetta, ma se il loro modello qui non è più stampabile la stampa automatica per loro si ferma.</p><div className="page-actions"><button className="button" type="button" disabled={saving} onClick={() => setDraft(null)}>Annulla</button><button className="button primary" type="button" disabled={disabled || saving} onClick={() => void confirm()}>{saving ? 'Importazione…' : 'Importa il catalogo'}</button></div></div></div>}
      {issues.length > 0 && <details><summary>Da controllare: {issues.length} modelli con avviso, bloccati o mancanti</summary>
        <table className="catalog-table"><thead><tr><th>Modello</th><th>Articoli</th><th>Stato</th><th>Avvisi</th></tr></thead>
          <tbody>{issues.map(l => <tr key={l.id}><td>{l.folder ? `${l.folder} · ` : ''}{l.name}</td><td>{l.codes.join(', ') || '—'}</td><td>{l.status}</td><td>{(l.warnings ?? []).join(' · ') || '—'}</td></tr>)}</tbody></table>
      </details>}
    </div>
  </section>;
}
