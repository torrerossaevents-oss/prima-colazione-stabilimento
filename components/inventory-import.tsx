'use client';
/**
 * Inventario iniziale da Excel o CSV (richiesta del PC reparto con l'ok di Teo, 01/12/2026; da confermare da Teo).
 * Modello → file → anteprima riga per riga → conferma con responsabile e «ho contato i cartoni reali». I controlli sono
 * quelli di planInventoryImport (lib/domain.ts), gli stessi che il server rifà su inventory.import.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CircleAlert, Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import { INVENTORY_EXPIRED, inventoryAlreadyLoadedText, planInventoryImport, todayRome, type Action, type State } from '../lib/domain';
import { downloadInventoryTemplate, readInventoryFile, type InventoryFile } from '../lib/inventory-io';

const date = (iso: string) => iso ? iso.split('-').reverse().join('/') : '—';
const n = (value: number) => value.toLocaleString('it-IT');

export default function InventoryImport({ state, busy, disabled, trial, saveError, pending = false, onClearError, onAction, onClose }: {
  state: State; busy: boolean; disabled: boolean; trial: boolean; saveError?: string;
  /** Un salvataggio senza risposta del server: il riquadro arancione con «Verifica» è dietro questa finestra. */
  pending?: boolean; onClearError?: () => void;
  onAction: (action: Action, message: string) => Promise<boolean>; onClose: () => void;
}) {
  const [file, setFile] = useState<{ name: string; data: InventoryFile } | null>(null);
  const [reading, setReading] = useState(false);
  const [localError, setLocalError] = useState('');
  const [forced, setForced] = useState<Set<number>>(new Set());
  const [responsible, setResponsible] = useState('');
  const [counted, setCounted] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const sequence = useRef(0);
  const dialogRef = useRef<HTMLElement>(null);
  const lock = busy || reading;
  const today = todayRome();
  const plan = useMemo(() => {
    if (!file) return null;
    try { return planInventoryImport(state, file.data.rows.map(r => ({ ...r, loadExisting: forced.has(r.row) })), today); }
    catch (e) { return e instanceof Error ? e.message : 'Inventario non valido.'; }
  }, [file, forced, state, today]);
  // Escape e il ritorno del fuoco: una sola volta all'apertura (onClose cambia a ogni disegno della pagina).
  const closeRef = useRef({ busy, onClose });
  closeRef.current = { busy, onClose };
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !closeRef.current.busy) closeRef.current.onClose(); };
    document.addEventListener('keydown', key);
    const old = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = old; before?.focus(); };
  }, []);
  async function read(chosen?: File) {
    if (!chosen || lock) return;
    const request = ++sequence.current;
    onClearError?.(); setReading(true); setLocalError(''); setFile(null); setForced(new Set()); setCounted(false); setShowAll(false);
    try { const data = await readInventoryFile(chosen); if (request === sequence.current) setFile({ name: chosen.name, data }); }
    catch (e) { if (request === sequence.current) setLocalError(e instanceof Error ? e.message : 'Non riesco a leggere questo file.'); }
    finally { if (request === sequence.current) setReading(false); }
  }
  async function template() {
    if (lock) return;
    onClearError?.(); setLocalError('');
    try { await downloadInventoryTemplate(state.products); } catch (e) { setLocalError(e instanceof Error ? e.message : 'Download del modello non riuscito.'); }
  }
  const ready = plan && typeof plan !== 'string' && !plan.errors && !plan.alreadyLoaded && plan.loadRows > 0;
  const canSave = Boolean(ready && responsible.trim() && counted && !lock && !disabled);
  async function save() {
    if (!canSave || !file || !plan || typeof plan === 'string') return;
    const action: Action = { type: 'inventory.import', file: file.name, responsible: responsible.trim(), counted: true, rows: file.data.rows.map(r => ({ ...r, ...(forced.has(r.row) ? { loadExisting: true } : {}) })) };
    const ok = await onAction(action, `Inventario iniziale caricato: ${plan.loadRows} ${plan.loadRows === 1 ? 'riga' : 'righe'}`);
    if (ok) onClose();
  }
  const rows = plan && typeof plan !== 'string' ? plan.rows : [];
  const shown = showAll ? rows : rows.filter(r => r.errors.length || r.existing || r.expired).concat(rows.filter(r => !r.errors.length && !r.existing && !r.expired)).slice(0, Math.max(20, rows.filter(r => r.errors.length || r.existing || r.expired).length));
  const skippedPresent = plan && typeof plan !== 'string' ? plan.skippedPresent : 0;
  const skippedCovered = plan && typeof plan !== 'string' ? plan.skippedCovered : 0;
  const trimmed = plan && typeof plan !== 'string' && plan.coveredTrimmed;
  const crt = plan && typeof plan !== 'string' ? plan.byProduct.filter(t => t.unit === 'CRT').reduce((sum, t) => sum + t.quantity, 0) : 0;
  const error = localError || (typeof plan === 'string' ? plan : '') || saveError || '';
  return <div className="modal-backdrop catalog-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="inventory-title" className="modal catalog-modal catalog-modal-import inventory-import">
      <header><div><h2 id="inventory-title">Inventario iniziale da Excel</h2><p>Carica il conteggio della merce già in cella. Controlla l’anteprima, poi conferma: è una sola operazione nello storico.{trial ? ' In prova: niente viene salvato sul server.' : ''}</p></div><button type="button" className="modal-close" onClick={onClose} disabled={busy} aria-label="Chiudi inventario iniziale"><X size={20}/></button></header>
      <div className="inventory-body">
        <div className="catalog-upload-box"><FileSpreadsheet size={36}/><div><h3>{file?.name || 'Scegli il file dell’inventario'}</h3><p>{reading ? 'Lettura e controllo del file…' : 'Formato .xlsx o .csv · massimo 5 MB · fino a 350 righe'}</p></div><label className={'button primary ' + (lock ? 'catalog-file-disabled' : '')}><Upload size={17}/>{file ? 'Cambia file' : 'Scegli file'}<input type="file" accept=".xlsx,.csv" disabled={lock || disabled} aria-label="Seleziona il file dell’inventario, Excel o CSV" onChange={e => { void read(e.target.files?.[0]); e.target.value = ''; }}/></label></div>
        <button type="button" className="text-button catalog-template" onClick={template} disabled={lock}><Download size={16}/>Scarica il modello Excel</button>
        <p className="catalog-section-hint">Colonne: Codice articolo, Lotto, Scadenza (gg/mm/aaaa), Quantità (nell’unità dell’articolo, CRT = cartoni), Area (vuota = area di produzione), Note. Una riga per articolo, lotto e area.</p>
        {error && <div className="catalog-error" role="alert"><CircleAlert size={19}/><span>{error}</span></div>}
        {pending && <div className="catalog-import-warnings" role="status"><span>Caricamento non confermato dal server: potrebbe essere già salvato. Chiudi questa finestra e usa «Verifica sul server» nel riquadro arancione in alto. Ripeterlo non crea doppioni.</span></div>}
        {plan && typeof plan !== 'string' && plan.alreadyLoaded && <div className="catalog-error inventory-stop" role="alert"><CircleAlert size={19}/><span>{inventoryAlreadyLoadedText(plan.alreadyLoaded)}</span></div>}
        {plan && typeof plan !== 'string' && file && <>
          <div className="catalog-import-counts"><div><strong>{n(rows.length)}</strong><span>Righe lette</span></div><div><strong>{n(plan.loadRows)}</strong><span>Da caricare{crt ? ` · ${n(crt)} CRT` : ''}</span></div><div><strong>{n(plan.errors)}</strong><span>Con errori</span></div></div>
          {plan.errors > 0 && <div className="catalog-error inventory-stop" role="alert"><CircleAlert size={19}/><span>{plan.errors === 1 ? '1 riga ha un errore' : `${plan.errors} righe hanno un errore`}: finché ci sono errori non si carica niente. Correggi il file e caricalo di nuovo.</span></div>}
          {(file.data.warnings.length > 0 || rows.some(r => r.expired && !r.errors.length) || skippedPresent > 0 || skippedCovered > 0 || trimmed) && <div className="catalog-import-warnings"><span>Da sapere prima di caricare</span><ul>
            {file.data.warnings.map((w, i) => <li key={i}>{w}</li>)}
            {rows.some(r => r.expired && !r.errors.length) && <li>{INVENTORY_EXPIRED === 'blocca' ? 'Merce già scaduta: si carica come bloccata (non si può prenotare né spedire) e lo storico lo dice. Scelta ancora da confermare da Teo.' : 'Merce già scaduta: non si carica.'}</li>}
            {skippedPresent > 0 && <li>{skippedPresent === 1 ? '1 riga è un lotto presente' : `${skippedPresent} righe sono lotti presenti`} con giacenza nel gestionale (per esempio dalla produzione contata dalle fotocellule): di base non si caricano, per non contarli due volte. Spunta «Carica comunque» solo se quei cartoni non sono già nel gestionale.</li>}
            {skippedCovered > 0 && <li>{skippedCovered === 1 ? '1 riga è un lotto' : `${skippedCovered} righe sono lotti`} già in un inventario caricato prima, anche se oggi a zero (la merce può essere partita): di base non si caricano. Spunta «Carica comunque» solo se sono cartoni nuovi.</li>}
            {trimmed && <li>L’elenco dei lotti degli inventari è arrivato al limite: i controlli degli inventari più vecchi non valgono più.</li>}
          </ul></div>}
          {plan.byProduct.length > 0 && <><div className="catalog-import-preview-head"><h3>Totali da caricare per articolo</h3><span>{plan.byProduct.length} {plan.byProduct.length === 1 ? 'articolo' : 'articoli'}</span></div>
            <div className="catalog-import-preview"><table className="catalog-table"><thead><tr><th>Articolo</th><th>Righe</th><th>Quantità</th><th>Di cui bloccata</th></tr></thead><tbody>{plan.byProduct.map(t => <tr key={t.productId}><td><span className="mono">{t.code}</span><small>{t.name}</small></td><td>{n(t.rows)}</td><td>{n(t.quantity)} {t.unit}</td><td>{t.blocked ? `${n(t.blocked)} ${t.unit}` : '—'}</td></tr>)}</tbody></table></div></>}
          <div className="catalog-import-preview-head"><h3>Anteprima riga per riga</h3><span>{shown.length} di {rows.length} righe</span></div>
          <div className="catalog-import-preview"><table className="catalog-table inventory-table"><thead><tr><th>Riga</th><th>Articolo</th><th>Lotto</th><th>Scadenza</th><th>Quantità</th><th>Area</th><th>Esito</th></tr></thead><tbody>{shown.map(r => <tr key={r.row}>
            <td>{r.row}</td><td><span className="mono">{r.code || '—'}</span>{r.productName && <small>{r.productName}</small>}</td><td className="mono">{r.lot || '—'}</td><td>{/^\d{4}-\d{2}-\d{2}$/.test(r.expiry) ? date(r.expiry) : r.expiry || '—'}</td><td>{r.quantity ? `${n(r.quantity)} ${r.unit ?? ''}` : '—'}</td><td>{r.area || '—'}</td>
            <td>{r.errors.length ? <span className="inventory-row-error"><span className="row-flag stop">Errore</span> {r.errors.join(' ')}</span>
              : r.skip === 'scaduta' ? <span className="inventory-row-note"><span className="row-flag">Scaduto: non caricato</span>{r.existing ? ` ${r.existing}.` : ' La merce già scaduta non si carica.'}</span>
              : r.existing ? <span className="inventory-row-note"><span className={'row-flag ' + (r.load ? 'warn' : '')}>{r.load ? (r.blocked ? 'Da caricare comunque, entra bloccato (scaduto)' : 'Da caricare comunque') : r.expired ? 'Non caricata (scaduta: se la carichi, entra bloccata)' : 'Non caricata'}</span> {r.existing}.<label className="check-label inventory-force"><input type="checkbox" checked={forced.has(r.row)} disabled={lock} onChange={e => setForced(prev => { const next = new Set(prev); if (e.target.checked) next.add(r.row); else next.delete(r.row); return next; })}/>Carica comunque (questi cartoni non sono già nel gestionale)</label></span>
              : r.blocked ? <span className="row-flag warn">Scaduto: caricato bloccato</span>
              : r.load ? <span className="row-flag ok">Da caricare</span>
              : <span className="row-flag">Non caricata</span>}{r.note && <small>Nota: {r.note}</small>}</td>
          </tr>)}</tbody></table></div>
          {shown.length < rows.length && <button type="button" className="text-button catalog-show-all" onClick={() => setShowAll(true)}>Mostra tutte le {rows.length} righe</button>}
          <p className="catalog-section-hint">L’anteprima controlla i lotti in giacenza e le lavorazioni: se un lotto già esaurito e archiviato ha un’altra scadenza, lo dice il server alla conferma e niente viene caricato.</p>
          {ready && <fieldset className="inventory-confirm"><legend>Conferma</legend>
            <label className="field"><span>Responsabile del conteggio</span><input value={responsible} onChange={e => setResponsible(e.target.value)} maxLength={100} placeholder="Nome di chi ha contato" disabled={lock}/></label>
            <label className="check-label"><input type="checkbox" checked={counted} onChange={e => setCounted(e.target.checked)} disabled={lock}/>Ho contato i cartoni reali in cella: le quantità del file sono quelle vere.</label>
          </fieldset>}
        </>}
      </div>
      <footer><button type="button" className="button secondary" onClick={onClose} disabled={busy}>Chiudi</button>{!(plan && typeof plan !== 'string' && plan.alreadyLoaded) && <button type="button" className="button primary" disabled={!canSave} onClick={save}><Check size={18}/>{busy ? 'Caricamento…' : ready ? `Carica ${plan && typeof plan !== 'string' ? plan.loadRows : 0} ${plan && typeof plan !== 'string' && plan.loadRows === 1 ? 'riga' : 'righe'}` : 'Carica inventario'}</button>}</footer>
    </section>
  </div>;
}
