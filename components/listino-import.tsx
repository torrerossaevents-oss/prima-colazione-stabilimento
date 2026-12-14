"use client";
/**
 * «Importa listino» (PR G, pezzo G2, 14/12/2026): il file di TeamSystem degli articoli (prezzi dei listini 1-8, IVA,
 * unità) oppure dei clienti (listino e sconti). Colonne scelte a video e ricordate nelle impostazioni; anteprima con
 * nuovi, cambiati, uguali, da controllare, da sistemare; niente si salva prima di «Conferma»; seconda conferma per i
 * cambi grandi. La logica è in lib/listino-import.ts (provata in tests/listino-import.test.ts).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, CircleAlert, FileSpreadsheet, Upload, X } from 'lucide-react';
import { lockScroll } from '../lib/scroll-lock';
import { DEFAULT_PRICE_LIST, PRICE_LISTS, defaultPriceList, priceListName, todayRome, type Action, type PriceListKey, type State } from '../lib/domain';
import {
  customerPricesAction, diffCustomerLists, diffPriceList, fieldsOf, guessMapping, mappingForSettings, missingFields, priceAction, readTable, sameMapping,
  type ArticlePlan, type CustomerPlan, type ImportKind, type ImportTable, type Mapping,
} from '../lib/listino-import';

type Props = { state: State; busy: boolean; disabled: boolean; onAction: (action: Action, message?: string) => Promise<boolean | undefined>; onClose: () => void };
type ArticleGroup = 'cambiato' | 'nuovo' | 'uguale' | 'controllare' | 'da-sistemare' | 'spariti';
type CustomerGroup = 'cambiato' | 'uguale' | 'controllare' | 'da-sistemare' | 'non-in-anagrafica';
const count = (n: number) => new Intl.NumberFormat('it-IT').format(n);
const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;
const dayText = (d: string) => d.split('-').reverse().join('/');

export default function ListinoImport({ state, busy, disabled, onAction, onClose }: Props) {
  const [kind, setKind] = useState<ImportKind>('articoli');
  const [table, setTable] = useState<ImportTable | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [articleGroup, setArticleGroup] = useState<ArticleGroup>('cambiato');
  const [customerGroup, setCustomerGroup] = useState<CustomerGroup>('cambiato');
  const [newCodes, setNewCodes] = useState<Set<string>>(new Set());
  const [updatedAt, setUpdatedAt] = useState(() => todayRome());
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [remember, setRemember] = useState<{ map: Record<string, string>; message: string } | null>(null);
  const remembering = useRef(false);
  const dialogRef = useRef<HTMLElement>(null);
  const sequence = useRef(0);
  const lock = busy || saving || reading;
  const today = todayRome();
  const missing = table ? missingFields(kind, mapping) : [];
  const articlePlan = useMemo<ArticlePlan | null>(() => (table && kind === 'articoli' && !missing.length ? diffPriceList(state, table, mapping) : null), [state, table, mapping, kind, missing.length]);
  const customerPlan = useMemo<CustomerPlan | null>(() => (table && kind === 'clienti' && !missing.length ? diffCustomerLists(state, table, mapping) : null), [state, table, mapping, kind, missing.length]);
  const articleAction = articlePlan ? priceAction(articlePlan, newCodes, updatedAt) : null;
  const customerAction = customerPlan && table ? customerPricesAction(customerPlan, table.fileName) : null;
  const catalogFull = articlePlan ? state.products.length + newCodes.size > 350 : false;
  const dateError = !/^\d{4}-\d{2}-\d{2}$/.test(updatedAt) ? 'Scrivi la data del listino.' : updatedAt > today ? 'La data del listino non può essere dopo oggi.' : '';
  const canConfirm = !lock && !disabled && (kind === 'articoli' ? Boolean(articleAction) && !catalogFull && !dateError : Boolean(customerAction));

  function reset(next: ImportKind) { sequence.current++; setKind(next); setTable(null); setMapping({}); setError(''); setNewCodes(new Set()); setConfirming(false); setReading(false); }
  function close() { if (saving) return; sequence.current++; onClose(); }
  const closeRef = useRef(close); closeRef.current = close;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = dialogRef.current;
    el?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    const focusable = () => Array.from(el?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href],summary') ?? []).filter(x => x.getClientRects().length > 0);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); closeRef.current(); return; }
      if (e.key !== 'Tab') return;
      const list = focusable(); if (!list.length) return;
      const first = list[0], last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', key);
    const unlock = lockScroll();
    return () => { document.removeEventListener('keydown', key); unlock(); before?.focus(); };
  }, []);

  async function read(file?: File) {
    if (!file || lock) return;
    const request = ++sequence.current;
    setReading(true); setError(''); setTable(null); setConfirming(false); setNewCodes(new Set());
    try {
      const result = await readTable(file, kind);
      if (request !== sequence.current) return;
      setTable(result); setMapping(guessMapping(kind, result.headers, state.carichi?.priceImportMap));
    } catch (e) { if (request === sequence.current) setError(e instanceof Error ? e.message : 'Non riesco a leggere questo file.'); }
    finally { if (request === sequence.current) setReading(false); }
  }
  function setColumn(field: string, value: string) { setConfirming(false); setMapping(m => { const next = { ...m }; if (value === '') delete next[field]; else { const column = Number(value); for (const k of Object.keys(next)) if (next[k] === column) delete next[k]; next[field] = column; } return next; }); }

  async function confirm() {
    if (!canConfirm || !table) return;
    const needsSecond = kind === 'articoli' && articlePlan!.second.needed;
    if (needsSecond && !confirming) { setConfirming(true); return; }
    setSaving(true); setError('');
    let handedOff = false;
    try {
      const action = kind === 'articoli' ? articleAction! : customerAction!;
      const message = kind === 'articoli'
        ? `Listino aggiornato al ${dayText(updatedAt)}: ${plural(action.type === 'catalog.prices' ? action.rows.length : 0, 'articolo', 'articoli')}${newCodes.size ? `, ${plural(newCodes.size, 'nuovo', 'nuovi')}` : ''}`
        : `Listini dei clienti aggiornati: ${plural(action.type === 'customer.prices' ? action.rows.length : 0, 'cliente', 'clienti')}`;
      const ok = await onAction(action, message);
      if (!ok) { setError('L’importazione non è stata confermata dal server. Il file e le scelte sono ancora qui: controlla e riprova.'); setConfirming(false); return; }
      // Colonne ricordate per la prossima volta (impostazioni condivise fra le postazioni). Si salvano con un'azione a parte
      // dopo che la pagina ha ricevuto la versione nuova (effetto qui sotto): la stessa funzione chiamata due volte di fila
      // userebbe ancora la versione di prima e il server la rifiuterebbe.
      const map = mappingForSettings(kind, table.headers, mapping, state.carichi?.priceImportMap);
      if (!sameMapping(state.carichi?.priceImportMap, map)) { handedOff = true; setRemember({ map, message: message + ', colonne del file ricordate' }); return; }
      onClose();
    } finally { if (!handedOff) setSaving(false); }
  }
  useEffect(() => {
    if (!remember || busy || remembering.current) return;
    remembering.current = true;
    void onAction({ type: 'carichi.update', settings: { priceImportMap: remember.map } }, remember.message).finally(() => onClose());
  }, [remember, busy, onAction, onClose]);

  const fields = fieldsOf(kind);
  return <div className="modal-backdrop catalog-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
    <section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="listino-title" className="modal catalog-modal catalog-modal-import listino-modal">
      <header><div><h2 id="listino-title">Importa listino da TeamSystem</h2><p>Prezzi degli articoli o listino dei clienti. Prima vedi l’anteprima: niente si salva finché non confermi.</p></div><button type="button" className="modal-close" onClick={close} disabled={saving} aria-label="Chiudi l’importazione del listino"><X size={20}/></button></header>
      <div className="listino-body">
        <div className="tabs" role="group" aria-label="Che file importi">{([['articoli', 'Articoli e prezzi'], ['clienti', 'Listino dei clienti']] as const).map(([k, label]) => <button key={k} type="button" data-autofocus={k === kind ? true : undefined} className={'tab ' + (kind === k ? 'active' : '')} aria-pressed={kind === k} disabled={lock} onClick={() => reset(k)}>{label}</button>)}</div>
        <div className="catalog-upload-box">
          <FileSpreadsheet size={36} aria-hidden="true"/>
          <div><h3>{table?.fileName || (kind === 'articoli' ? 'File degli articoli di TeamSystem' : 'File dei clienti di TeamSystem')}</h3><p>{reading ? 'Lettura del file…' : kind === 'articoli' ? 'Griglia degli articoli salvata in Excel (.xlsx) o CSV, con i prezzi dei listini 1-8.' : 'Griglia dei clienti: il file .gam di TeamSystem, oppure CSV o Excel. Servono il codice e il listino.'}</p></div>
          <label className={'button primary ' + (lock || disabled ? 'catalog-file-disabled' : '')}><Upload size={17}/>{table ? 'Cambia file' : 'Scegli file'}<input type="file" accept={kind === 'articoli' ? '.xlsx,.csv,.txt' : '.gam,.csv,.txt,.tsv,.xlsx'} disabled={lock || disabled} aria-label={kind === 'articoli' ? 'Scegli il file degli articoli' : 'Scegli il file dei clienti'} onChange={e => { read(e.target.files?.[0]); e.target.value = ''; }}/></label>
        </div>
        {kind === 'clienti' && <ListNames state={state} busy={lock} disabled={disabled} onAction={onAction}/>}
        {error && <div className="catalog-error" role="alert"><CircleAlert size={19}/><span>{error}</span></div>}
        {table && <details className="listino-columns" open={missing.length > 0 || undefined}>
          <summary>Colonne del file <span>{missing.length ? `manca ${missing.join(' e ')}` : `${Object.keys(mapping).length} scelte su ${table.headers.filter(Boolean).length}`}</span></summary>
          <p className="form-help">Il gestionale propone le colonne dai nomi e ricorda le tue scelte per la prossima volta. Una colonna di prezzo non scelta lascia quei prezzi come sono; una cella vuota toglie il prezzo.</p>
          <div className="listino-columns-grid">{fields.map(f => <label key={f.key} className="field"><span>{f.label}{f.required ? ' *' : ''}</span><select value={mapping[f.key] ?? ''} disabled={lock} onChange={e => setColumn(f.key, e.target.value)}><option value="">Non nel file</option>{table.headers.map((h, i) => h ? <option key={i} value={i}>{h}</option> : null)}</select></label>)}</div>
        </details>}
        {table && missing.length > 0 && <div className="catalog-error" role="alert"><CircleAlert size={19}/><span>Scegli la colonna di {missing.join(' e ')} per vedere l’anteprima.</span></div>}
        {articlePlan && <ArticlePreview plan={articlePlan} state={state} group={articleGroup} onGroup={setArticleGroup} newCodes={newCodes} onNew={setNewCodes} lock={lock}/>}
        {customerPlan && <CustomerPreview plan={customerPlan} state={state} group={customerGroup} onGroup={setCustomerGroup}/>}
        {articlePlan && <label className="field listino-date"><span>Listino aggiornato al</span><input type="date" value={updatedAt} max={today} disabled={lock} onChange={e => { setUpdatedAt(e.target.value); setConfirming(false); }}/><small>{dateError || 'La data dell’esportazione da TeamSystem. Dopo 30 giorni il catalogo avvisa che il listino è vecchio.'}</small></label>}
        {catalogFull && <div className="catalog-error" role="alert"><CircleAlert size={19}/><span>Con gli articoli nuovi scelti il catalogo arriverebbe a {state.products.length + newCodes.size}: il limite è 350. Togli qualche spunta.</span></div>}
      </div>
      {confirming && articlePlan ? <footer className="listino-second" role="alertdialog" aria-labelledby="listino-second-title" aria-describedby="listino-second-text">
        <div><b id="listino-second-title">Cambio grande: controlla prima di importare</b><p id="listino-second-text">Rispetto al gestionale {articlePlan.second.reasons.join('; ')}. Se il file è quello giusto, importa; altrimenti torna all’anteprima.</p></div>
        <button type="button" className="button secondary" onClick={() => setConfirming(false)} disabled={saving}>Torna all’anteprima</button>
        <button type="button" className="button primary" onClick={confirm} disabled={!canConfirm}><Check size={18}/>{saving ? 'Importazione…' : 'Sì, importa i prezzi'}</button>
      </footer> : <footer>
        <span className="dirty-note" aria-live="polite">{table && !missing.length ? (kind === 'articoli' ? (articleAction ? `Da salvare: ${plural(articleAction.rows.length, 'articolo', 'articoli')}${newCodes.size ? ` e ${plural(newCodes.size, 'nuovo', 'nuovi')}` : ''}` : 'Niente da salvare') : customerAction ? `Da salvare: ${plural(customerAction.rows.length, 'cliente', 'clienti')}` : 'Niente da cambiare: listini e sconti sono già uguali') : ''}</span>
        <button type="button" className="button secondary" onClick={close} disabled={saving}>Chiudi</button>
        <button type="button" className="button primary" onClick={confirm} disabled={!canConfirm}><Check size={18}/>{saving ? 'Importazione…' : 'Conferma e importa'}</button>
      </footer>}
    </section>
  </div>;
}

function Counts({ items, active, onPick }: { items: [string, string, number][]; active: string; onPick: (key: string) => void }) {
  return <div className="listino-counts" role="group" aria-label="Righe dell’anteprima">{items.map(([key, label, n]) => <button key={key} type="button" className={'listino-count listino-count-' + key + (active === key ? ' active' : '')} aria-pressed={active === key} onClick={() => onPick(key)}><strong>{count(n)}</strong><span>{label}</span></button>)}</div>;
}
function Notes({ problems = [], checks = [], differs = [] }: { problems?: string[]; checks?: string[]; differs?: string[] }) {
  if (!problems.length && !checks.length && !differs.length) return <span className="listino-none">—</span>;
  return <ul className="listino-notes">{problems.map((t, i) => <li key={'p' + i} className="row-flag stop">{t}</li>)}{checks.map((t, i) => <li key={'c' + i} className="row-flag warn">{t}</li>)}{differs.length > 0 && <li className="row-flag">Diverso da TeamSystem: {differs.join(', ')}. Non cambia da qui.</li>}</ul>;
}
function Preview({ title, shown, total, children }: { title: string; shown: number; total: number; children: ReactNode }) {
  return <><div className="catalog-import-preview-head"><h3>{title}</h3><span>{shown < total ? `Prime ${count(shown)} di ${count(total)} righe` : plural(total, 'riga', 'righe')}</span></div>{total ? <div className="catalog-import-preview listino-preview">{children}</div> : <p className="form-help listino-empty">Nessuna riga in questo gruppo.</p>}</>;
}
const SHOW = 200;

function ArticlePreview({ plan, state, group, onGroup, newCodes, onNew, lock }: { plan: ArticlePlan; state: State; group: ArticleGroup; onGroup: (g: ArticleGroup) => void; newCodes: Set<string>; onNew: (s: Set<string>) => void; lock: boolean }) {
  const c = plan.counts;
  const rows = group === 'spariti' ? [] : plan.rows.filter(r => group === 'controllare' ? r.status !== 'da-sistemare' && r.checks.length > 0 : r.status === group);
  const titles: Record<ArticleGroup, string> = { cambiato: 'Prezzi che cambiano', nuovo: 'Articoli non nel catalogo', uguale: 'Già uguali (si aggiorna solo la data)', controllare: 'Da controllare: si importano, ma guardali', 'da-sistemare': 'Da sistemare: non si importano', spariti: 'Nel catalogo ma non nel file' };
  const creatable = plan.rows.filter(r => r.status === 'nuovo' && r.create);
  return <section className="listino-preview-block" aria-label="Anteprima degli articoli">
    {plan.warnings.length > 0 && <div className="catalog-import-warnings"><b>Da sapere</b><ul>{plan.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
    <Counts active={group} onPick={g => onGroup(g as ArticleGroup)} items={[['cambiato', 'Cambiati', c.cambiati], ['nuovo', 'Nuovi', c.nuovi], ['uguale', 'Uguali', c.uguali], ['controllare', 'Da controllare', c.daControllare], ['da-sistemare', 'Da sistemare', c.daSistemare], ['spariti', 'Non nel file', c.spariti]]}/>
    {group === 'nuovo' && creatable.length > 0 && <p className="form-help">Gli articoli nuovi si creano solo con la spunta, a cartoni e con il prezzo del file. Prima controlla che non siano già nel catalogo con un altro codice.</p>}
    {group === 'spariti' ? <Preview title={titles.spariti} shown={Math.min(SHOW, plan.spariti.length)} total={plan.spariti.length}><table className="catalog-table"><thead><tr><th>Codice</th><th>Articolo</th><th>Cosa succede</th></tr></thead><tbody>{plan.spariti.slice(0, SHOW).map(p => <tr key={p.code}><td className="mono" data-label="Codice">{p.code}</td><td data-label="Articolo">{p.name}</td><td className="listino-wide" data-label="Cosa succede">I prezzi restano quelli di prima e risultano «non aggiornati».</td></tr>)}</tbody></table></Preview>
      : <Preview title={titles[group]} shown={Math.min(SHOW, rows.length)} total={rows.length}><table className="catalog-table"><thead><tr>{group === 'nuovo' && <th>Crea</th>}<th>Riga</th><th>Codice</th><th>Descrizione</th><th>UM</th><th>Prezzi</th><th>Note</th></tr></thead><tbody>{rows.slice(0, SHOW).map((r, i) => <tr key={r.row + '-' + i}>
        {group === 'nuovo' && <td data-label="Crea">{r.create ? <input type="checkbox" className="listino-check" checked={newCodes.has(r.code)} disabled={lock} aria-label={`Crea l’articolo ${r.code}`} onChange={e => { const next = new Set(newCodes); if (e.target.checked) next.add(r.code); else next.delete(r.code); onNew(next); }}/> : <span className="listino-none" title={r.createProblem}>—</span>}</td>}
        <td className="num" data-label="Riga">{r.row}</td><td className="mono" data-label="Codice">{r.code || '—'}</td><td data-label="Descrizione">{r.name || state.products.find(p => p.id === r.productId)?.name || '—'}</td><td data-label="UM">{r.unit || '—'}</td>
        <td className="listino-wide" data-label="Prezzi">{r.changes.length ? <ul className="listino-changes">{r.changes.map((ch, k) => <li key={k} className={ch.big ? 'big' : ''}>{ch.before === '—' ? `${ch.what}: ${ch.after} (prima non c’era)` : `${ch.what}: ${ch.before} → ${ch.after}`}</li>)}</ul> : r.status === 'nuovo' ? <ul className="listino-changes">{Object.entries(r.prices).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => <li key={k}>{priceListName(state, Number(k))}: {Number(v).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 3 })}</li>)}</ul> : <span className="listino-none">Nessun cambio</span>}</td>
        <td className="listino-wide listino-note" data-label="Note"><Notes problems={r.problems} checks={r.checks} differs={r.differs}/>{r.createProblem && <span className="row-flag">{r.createProblem}</span>}</td>
      </tr>)}</tbody></table></Preview>}
    <p className="catalog-section-hint">Prezzi in euro per l’unità di misura di TeamSystem, IVA esclusa. Un’unità di misura diversa da quella dell’articolo blocca la riga: un prezzo al pezzo non è un prezzo al cartone.</p>
  </section>;
}

function CustomerPreview({ plan, state, group, onGroup }: { plan: CustomerPlan; state: State; group: CustomerGroup; onGroup: (g: CustomerGroup) => void }) {
  const c = plan.counts;
  const rows = plan.rows.filter(r => group === 'controllare' ? Boolean(r.customerId) && r.checks.length > 0 : r.status === group);
  const titles: Record<CustomerGroup, string> = { cambiato: 'Clienti che cambiano', uguale: 'Già uguali', controllare: 'Da controllare', 'da-sistemare': 'Da sistemare: non si importano', 'non-in-anagrafica': 'Non in anagrafica: ignorati' };
  const listText = (n: number | null | undefined) => n === undefined ? 'invariato' : n === null ? `nessuno (vale il ${defaultPriceList(state)})` : `${n} · ${priceListName(state, n)}`;
  const discountText = (d: number[] | null | undefined) => !d?.length ? 'nessuno' : d.map(x => `${x.toLocaleString('it-IT')}%`).join(' + ');
  return <section className="listino-preview-block" aria-label="Anteprima dei listini dei clienti">
    {plan.warnings.length > 0 && <div className="catalog-import-warnings"><b>Da sapere</b><ul>{plan.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
    {plan.unknownNames.length > 0 && <div className="catalog-import-warnings" role="status"><b>Nomi di listino non riconosciuti</b><ul>{plan.unknownNames.map(u => <li key={u.name}>«{u.name}»: {plural(u.customers, 'cliente', 'clienti')}. Scrivilo nel listino giusto in «Nomi dei listini» qui sopra e l’anteprima si aggiorna.</li>)}</ul></div>}
    <Counts active={group} onPick={g => onGroup(g as CustomerGroup)} items={[['cambiato', 'Cambiati', c.cambiati], ['uguale', 'Uguali', c.uguali], ['controllare', 'Da controllare', c.daControllare], ['da-sistemare', 'Da sistemare', c.daSistemare], ['non-in-anagrafica', 'Non in anagrafica', c.nonInAnagrafica]]}/>
    {c.diversi > 0 && <p className="form-help">{plural(c.diversi, 'cliente ha', 'clienti hanno')} «Listino articolo» e «Listino generale» diversi: si usa il listino articolo. Sono fra quelli da controllare.</p>}
    <Preview title={titles[group]} shown={Math.min(SHOW, rows.length)} total={rows.length}><table className="catalog-table"><thead><tr><th>Codice</th><th>Cliente</th><th>Nel file</th><th>Listino</th><th>Sconti di TeamSystem</th><th>Note</th></tr></thead><tbody>{rows.slice(0, SHOW).map((r, i) => <tr key={r.row + '-' + i}>
      <td className="mono" data-label="Codice">{r.code || '—'}</td><td data-label="Cliente">{r.name || '—'}</td>
      <td data-label="Nel file"><small>Listino articolo: {r.articolo || '—'}</small><small>Listino generale: {r.generale || '—'}</small></td>
      <td data-label="Listino">{r.customerId ? <>{r.before.priceList ? `${r.before.priceList}` : 'nessuno'} → {listText(r.priceList)}</> : '—'}</td>
      <td data-label="Sconti di TeamSystem">{r.customerId && r.discounts !== undefined ? <>{discountText(r.before.discounts)} → {discountText(r.discounts)}</> : '—'}</td>
      <td className="listino-wide listino-note" data-label="Note"><Notes problems={r.problems} checks={r.checks}/></td>
    </tr>)}</tbody></table></Preview>
    <p className="catalog-section-hint">Si aggiornano solo i clienti già in anagrafica. Gli sconti si copiano per mostrarli: li applica TeamSystem. Un listino senza prezzi nel catalogo (per esempio l’1) fa usare il predefinito e segna gli ordini «da controllare».</p>
  </section>;
}

/** Nomi dei listini come in TeamSystem e listino predefinito: stanno nelle impostazioni, mai nel codice. */
function ListNames({ state, busy, disabled, onAction }: { state: State; busy: boolean; disabled: boolean; onAction: Props['onAction'] }) {
  const saved = state.carichi?.priceListNames ?? {};
  const [names, setNames] = useState<Record<string, string>>(() => Object.fromEntries(PRICE_LISTS.map(k => [k, saved[k] ?? ''])));
  const [def, setDef] = useState(String(defaultPriceList(state)));
  const [working, setWorking] = useState(false);
  const dirty = PRICE_LISTS.some(k => (names[k] ?? '').trim() !== (saved[k] ?? '')) || Number(def) !== defaultPriceList(state);
  async function save() {
    if (!dirty || busy || working) return;
    setWorking(true);
    try {
      const priceListNames = Object.fromEntries(PRICE_LISTS.map(k => [k, (names[k] ?? '').trim()])) as Partial<Record<PriceListKey, string>>;
      await onAction({ type: 'carichi.update', settings: { priceListNames, defaultPriceList: Number(def) === DEFAULT_PRICE_LIST ? null : Number(def) } }, 'Nomi dei listini salvati');
    } finally { setWorking(false); }
  }
  return <details className="listino-columns listino-names">
    <summary>Nomi dei listini <span>predefinito {defaultPriceList(state)} · {priceListName(state, defaultPriceList(state))}</span></summary>
    <p className="form-help">Scrivi i nomi come in TeamSystem (campo «Listino articolo» del cliente): servono a trasformare il nome nel numero. Il predefinito vale per i clienti senza listino.</p>
    <div className="listino-columns-grid">{PRICE_LISTS.map(k => <label key={k} className="field"><span>Listino {k}</span><input value={names[k] ?? ''} maxLength={40} disabled={busy || disabled} onChange={e => setNames(n => ({ ...n, [k]: e.target.value }))} placeholder={`Listino ${k}`}/></label>)}
      <label className="field"><span>Listino predefinito</span><select value={def} disabled={busy || disabled} onChange={e => setDef(e.target.value)}>{PRICE_LISTS.map(k => <option key={k} value={k}>{k}</option>)}</select></label></div>
    <div className="page-actions"><button type="button" className="button secondary small" disabled={!dirty || busy || disabled || working} onClick={save}>{working ? 'Salvataggio…' : 'Salva i nomi'}</button></div>
  </details>;
}
