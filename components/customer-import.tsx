'use client';
/**
 * Import dell'anagrafica clienti da CSV o Excel (richiesta di Teo dal PC reparto, 02/12/2026).
 * Modello → file → anteprima (nuovi, aggiornati, già uguali, errori) → conferma. I controlli sono quelli di
 * planCustomerImport (lib/domain.ts), gli stessi che il server rifà su customer.import. Mai cancellazioni.
 */
import { lockScroll } from '../lib/scroll-lock';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CircleAlert, Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import { DELIVERY_NAMES, planCustomerImport, type Action, type CustomerImportStatus, type State } from '../lib/domain';
import { downloadCustomerTemplate, readCustomerFile, type CustomerFile } from '../lib/customer-io';

const n = (value: number) => value.toLocaleString('it-IT');
const statusNames: Record<CustomerImportStatus, string> = { nuovo: 'Nuovo', aggiornato: 'Aggiornato', invariato: 'Già uguale', errore: 'Errore' };
/** Colonna «Contatti e GDO» dell'anteprima (carichi, 11/12/2026). */
const contactsOf = (c: { phone?: string; email?: string; gdo?: boolean; minResidualPercent?: number | null; deliveryWindow?: string }) => [c.phone, c.email, c.gdo ? `GDO${c.minResidualPercent ? ` · vita residua ${c.minResidualPercent} %` : ''}` : c.minResidualPercent ? `Vita residua ${c.minResidualPercent} %` : '', c.deliveryWindow ? `Orario ${c.deliveryWindow}` : ''].filter((t): t is string => Boolean(t));
const statusTone: Record<CustomerImportStatus, string> = { nuovo: 'ok', aggiornato: 'warn', invariato: '', errore: 'stop' };

export default function CustomerImport({ state, busy, disabled, trial, saveError, onClearError, onAction, onClose }: {
  state: State; busy: boolean; disabled: boolean; trial: boolean; saveError?: string; onClearError?: () => void;
  onAction: (action: Action, message: string) => Promise<boolean>; onClose: () => void;
}) {
  const [file, setFile] = useState<{ name: string; data: CustomerFile } | null>(null);
  const [reading, setReading] = useState(false);
  const [localError, setLocalError] = useState('');
  const [showAll, setShowAll] = useState(false);
  const sequence = useRef(0);
  const dialogRef = useRef<HTMLElement>(null);
  const lock = busy || reading;
  const plan = useMemo(() => file ? planCustomerImport(state, file.data.rows) : null, [file, state]);
  const closeRef = useRef({ busy, onClose });
  closeRef.current = { busy, onClose };
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !closeRef.current.busy) closeRef.current.onClose(); };
    document.addEventListener('keydown', key);
    const unlock = lockScroll();
    return () => { document.removeEventListener('keydown', key); unlock(); before?.focus(); };
  }, []);
  async function read(chosen?: File) {
    if (!chosen || lock) return;
    const request = ++sequence.current;
    onClearError?.(); setReading(true); setLocalError(''); setFile(null); setShowAll(false);
    try { const data = await readCustomerFile(chosen, { names: state.carichi?.priceListNames }); if (request === sequence.current) setFile({ name: chosen.name, data }); }
    catch (e) { if (request === sequence.current) setLocalError(e instanceof Error ? e.message : 'Non riesco a leggere questo file.'); }
    finally { if (request === sequence.current) setReading(false); }
  }
  async function template() {
    if (lock) return;
    onClearError?.(); setLocalError('');
    try { await downloadCustomerTemplate(); } catch (e) { setLocalError(e instanceof Error ? e.message : 'Download del modello non riuscito.'); }
  }
  const changed = plan ? plan.added + plan.updated : 0;
  // In prova l'import non parte mai: un file di clienti veri non deve finire nei dati di prova.
  const ready = Boolean(plan && !plan.fileError && !plan.errors && changed > 0 && !trial);
  async function save() {
    if (!ready || !file || !plan || lock || disabled || trial) return;
    const ok = await onAction({ type: 'customer.import', file: file.name, rows: file.data.rows }, `Clienti importati: ${plan.added} ${plan.added === 1 ? 'nuovo' : 'nuovi'}, ${plan.updated} ${plan.updated === 1 ? 'aggiornato' : 'aggiornati'}`);
    if (ok) onClose();
  }
  const rows = plan?.rows ?? [];
  const ordered = [...rows.filter(r => r.status === 'errore'), ...rows.filter(r => r.status === 'nuovo' || r.status === 'aggiornato'), ...rows.filter(r => r.status === 'invariato')];
  const shown = showAll ? ordered : ordered.slice(0, Math.max(30, rows.filter(r => r.status === 'errore').length));
  const warned = rows.filter(r => r.status !== 'errore' && r.warnings.length).length;
  const error = localError || saveError || '';
  return <div className="modal-backdrop catalog-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="customer-import-title" className="modal catalog-modal catalog-modal-import inventory-import">
      <header><div><h2 id="customer-import-title">Importa clienti da file</h2><p>Carica l’elenco dei clienti, controlla l’anteprima, poi conferma. Nessun cliente viene cancellato.</p></div><button type="button" className="modal-close" onClick={onClose} disabled={busy} aria-label="Chiudi l’import dei clienti"><X size={20}/></button></header>
      <div className="inventory-body">
        <div className="catalog-upload-box"><FileSpreadsheet size={36}/><div><h3>{file?.name || 'Scegli il file dei clienti'}</h3><p>{reading ? 'Lettura e controllo del file…' : 'Formato .xlsx o .csv con il punto e virgola · massimo 5 MB · fino a 300 clienti'}</p></div><label className={'button primary ' + (lock ? 'catalog-file-disabled' : '')}><Upload size={17}/>{file ? 'Cambia file' : 'Scegli file'}<input type="file" accept=".xlsx,.csv,.txt" disabled={lock || disabled || trial} aria-label="Seleziona il file dei clienti, Excel o CSV" onChange={e => { void read(e.target.files?.[0]); e.target.value = ''; }}/></label></div>
        <button type="button" className="text-button catalog-template" onClick={template} disabled={lock}><Download size={16}/>Scarica il modello Excel</button>
        {trial && <div className="catalog-import-warnings" role="status"><span>In modalità prova l’import dei clienti non è disponibile: un file di clienti veri resterebbe nei dati di prova di questo browser e nelle loro esportazioni. Esci dalla prova per importare. Il modello si può scaricare.</span></div>}
        <p className="catalog-section-hint">Colonne: codice; cod_secondario; ragione_sociale; partita_iva; codice_fiscale; sede_legale_indirizzo; sede_legale_cap; sede_legale_comune; sede_legale_prov; consegna (noi o ritira, facoltativa); indirizzo_consegna (più indirizzi separati da « | », nome facoltativo tra [ ]); note; telefono; email; gdo (sì o no); vita_residua_min (70 = 70 per cento); orario_consegna. Una riga con un codice già presente aggiorna quel cliente solo con le celle piene.</p>
        {error && <div className="catalog-error" role="alert"><CircleAlert size={19}/><span>{error}</span></div>}
        {plan && file && <>
          <div className="catalog-import-counts"><div><strong>{n(plan.added)}</strong><span>Nuovi</span></div><div><strong>{n(plan.updated)}</strong><span>Aggiornati</span></div><div><strong>{n(plan.unchanged)}</strong><span>Già uguali</span></div><div><strong>{n(plan.errors)}</strong><span>Con errori</span></div></div>
          {plan.fileError && <div className="catalog-error inventory-stop" role="alert"><CircleAlert size={19}/><span>{plan.fileError}</span></div>}
          {plan.errors > 0 && <div className="catalog-error inventory-stop" role="alert"><CircleAlert size={19}/><span>{plan.errors === 1 ? '1 riga ha un errore' : `${plan.errors} righe hanno un errore`}: finché ci sono errori non si importa niente. Correggi il file e caricalo di nuovo.</span></div>}
          {!plan.errors && !plan.fileError && !changed && <div className="catalog-import-warnings" role="status"><span>Tutte le righe sono già uguali all’anagrafica: non c’è niente da importare.</span></div>}
          {/* Gli avvisi del file (per esempio colonne ignorate) si vedono sempre: spiegano anche perché niente cambia. */}
          {(file.data.warnings.length > 0 || (warned > 0 && (changed > 0 || plan.errors > 0 || Boolean(plan.fileError)))) && <div className="catalog-import-warnings"><span>Da sapere prima di importare</span><ul>
            {file.data.warnings.map((w, i) => <li key={i}>{w}</li>)}
            {warned > 0 && (changed > 0 || plan.errors > 0 || Boolean(plan.fileError)) && <li>{warned === 1 ? '1 riga ha un avviso' : `${warned} righe hanno un avviso`} (per esempio «Da completare» quando manca qualche dato): si importa lo stesso, e il cliente resta da completare.</li>}
          </ul></div>}
          <div className="catalog-import-preview-head"><h3>Anteprima</h3><span>{shown.length} di {rows.length} righe</span></div>
          <div className="catalog-import-preview"><table className="catalog-table inventory-table"><thead><tr><th>Riga</th><th>Codice</th><th>Ragione sociale</th><th>P.IVA / Cod. fiscale</th><th>CAP</th><th>Consegna</th><th>Contatti e GDO</th><th>Esito</th></tr></thead><tbody>{shown.map(r => <tr key={r.row}>
            <td>{r.row}</td><td className="mono">{r.code || '—'}</td><td>{r.name || '—'}</td><td className="mono">{r.next ? <>{r.next.vatNumber || '—'}{r.next.taxCode && r.next.taxCode !== r.next.vatNumber && <small>{r.next.taxCode}</small>}</> : '—'}</td><td className="mono">{r.next?.legalCap || '—'}</td><td>{r.next ? (r.next.delivery ? DELIVERY_NAMES[r.next.delivery] : 'Non indicata') : '—'}</td>
            <td className="customer-import-contacts">{r.next ? (contactsOf(r.next).length ? contactsOf(r.next).map((t, i) => <small key={i}>{t}</small>) : '—') : '—'}</td>
            <td><span className={'row-flag ' + statusTone[r.status]}>{statusNames[r.status]}</span>{r.errors.length > 0 && <span className="inventory-row-error"> {r.errors.join(' ')}</span>}{r.status === 'aggiornato' && <small>Cambia: {r.changes.join(', ')}</small>}{r.status !== 'errore' && r.warnings.map((w, i) => <small key={i}>{w}</small>)}</td>
          </tr>)}</tbody></table></div>
          {shown.length < rows.length && <button type="button" className="text-button catalog-show-all" onClick={() => setShowAll(true)}>Mostra tutte le {rows.length} righe</button>}
        </>}
      </div>
      <footer><button type="button" className="button secondary" onClick={onClose} disabled={busy}>Chiudi</button><button type="button" className="button primary" disabled={!ready || lock || disabled} onClick={save}><Check size={18}/>{busy ? 'Importazione…' : ready && plan ? `Importa ${changed} ${changed === 1 ? 'cliente' : 'clienti'}` : 'Importa clienti'}</button></footer>
    </section>
  </div>;
}
