"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Package, Search, Plus, Upload, Download, X, ChevronRight, Pencil, FileSpreadsheet, Check, CircleAlert, ArrowDownToLine, Layers3, Tag, Lock, Ruler, Hash, Barcode } from 'lucide-react';
import { DEFAULT_CARTONS_PER_LAYER, DEFAULT_LAYERS_PER_PALLET, DEFAULT_SHELF_LIFE_MONTHS, PRICE_LISTS, defaultPriceList, priceListName, productionExpiry, productionLot, productLockReason, productPriceLists, stockIndex, todayRome, type Action, type PriceListKey, type Product, type State } from '../lib/domain';
import LabelPreview from './label-preview';
import ListinoImport from './listino-import';
import { priceFreshness } from '../lib/listino-import';
import { catalogPriceMode, legacyField, legacyLabel, legacyPriceDraft, legacyPriceInput, LEGACY_LISTS, type LegacyList, type LegacyPriceDraft } from '../lib/catalog-legacy-prices';
import { readCatalogFile, exportCatalog, downloadCatalogTemplate } from '../lib/catalog-io';
import { palletInput } from '../lib/pallet-plan';

type ProductInput = Omit<Product, 'id'>;
type Props = {
  state: State;
  busy: boolean;
  disabled: boolean;
  onAction: (action: Action, message?: string) => Promise<boolean | undefined>;
  onReceive: (productId?: string) => void;
  createRequested?: boolean;
  onCreateRequestHandled?: () => void;
  saveError?: string;
  onClearError?: () => void;
  /**
   * Opens the product sheet for this exact code (global search). With id and campo («Manca il codice dell'articolo» of
   * the order card, 14/12/2026) it opens that product in edit mode with the cursor on the field (data-campo).
   */
  focusRequest?: { code: string; nonce: number; id?: string; campo?: string } | null;
  /** Richiesta usata: chi la manda la toglie, così rientrando nel catalogo non si riapre niente (revisione del reparto, UI-2). */
  onFocusHandled?: () => void;
  /** False for the laboratorio profile: the catalog is read-only. */
  canEdit?: boolean;
};
type Dialog = { mode: 'new' | 'edit' | 'details' | 'import'; id?: string } | null;
type Draft = {code:string;name:string;category:string;kind:Product['kind'];unit:string;unitsPerBox:string;minStock:string;ean:string;piecesPerCarton:string;pieceWeightG:string;shelfLifeMonths:string;labelDescription:string;ingredients:string;storage:string;cartonsPerLayer:string;layersPerPallet:string;prices:LegacyPriceDraft};
const kindNames = { finished:'Prodotto finito', raw:'Materia prima', packaging:'Imballaggio' };
const count = (value:number) => new Intl.NumberFormat('it-IT').format(value);
const price = (value:number|null|undefined) => value == null ? '—' : new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR',minimumFractionDigits:2,maximumFractionDigits:3}).format(value);
const normalize = (value:string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('it').trim();
function draftOf(p?:Product):Draft { return { code:p?.code??'',name:p?.name??'',category:p?.category??'',kind:p?.kind??'finished',unit:p?.unit??'CRT',unitsPerBox:String(p?.unitsPerBox??1),minStock:String(p?.minStock??0),ean:p?.ean??'',piecesPerCarton:p?.piecesPerCarton?String(p.piecesPerCarton):'',pieceWeightG:p?.pieceWeightG?String(p.pieceWeightG):'',shelfLifeMonths:p?.shelfLifeMonths?String(p.shelfLifeMonths):'',labelDescription:p?.labelDescription??'',ingredients:p?.ingredients??'',storage:p?.storage??'',cartonsPerLayer:p?.cartonsPerLayer?String(p.cartonsPerLayer):'',layersPerPallet:p?.layersPerPallet?String(p.layersPerPallet):'',prices:legacyPriceDraft(p) }; }
/** Blank number fields are sent as null (= cleared); typed numbers as numbers. */
const optionalNumber = (v:string) => v.trim() === '' ? null : Number(v);
/** Pedana (carichi, 11/12/2026): «8 × 5 = 40 cartoni»; un campo vuoto vale la regola di base 9 × 6. */
function palletText(perLayer:number|null|undefined,layers:number|null|undefined):string { const a=perLayer??DEFAULT_CARTONS_PER_LAYER,b=layers??DEFAULT_LAYERS_PER_PALLET;return `${a} × ${b} = ${count(a*b)} cartoni`; }
function Field({label,hint,wide,children}:{label:string;hint?:string;wide?:boolean;children:ReactNode}) { return <label className={'field '+(wide?'span-2':'')}><span>{label}</span>{children}{hint&&<small>{hint}</small>}</label>; }
/**
 * Righe dell'ultimo listino rimaste fuori (correzioni v4.1, punto 7): restano visibili dopo «Conferma» finché la
 * prossima importazione non le sostituisce. Solo per l'amministrazione (il laboratorio non riceve l'elenco).
 */
function ToFixBox({state}:{state:State}) {
  const t=state.priceListToFix;if(!t?.rows.length)return null;
  return <details className="listino-columns listino-tofix"><summary><b>Da sistemare nel listino: {t.rows.length===1?'1 riga':`${count(t.rows.length)} righe`}</b><span>importazione del {dayText(t.at)}</span></summary>
    <p className="form-help">Queste righe del file non sono entrate: il loro prezzo nel gestionale è quello di prima (o manca). Sistema l’articolo o il file e importa di nuovo il listino: l’elenco si aggiorna da solo.</p>
    <div className="catalog-import-preview listino-preview"><table className="catalog-table"><thead><tr><th>Riga</th><th>Codice</th><th>Descrizione</th><th>Perché</th></tr></thead><tbody>{t.rows.map((r,i)=><tr key={r.row+'-'+i}><td className="num" data-label="Riga">{r.row}</td><td className="mono" data-label="Codice">{r.code||'—'}</td><td data-label="Descrizione">{r.name||state.products.find(p=>p.code.toUpperCase()===r.code.toUpperCase())?.name||'—'}</td><td className="listino-wide listino-note" data-label="Perché">{r.text}</td></tr>)}</tbody></table></div>
  </details>;
}
/** Listini (PR G, pezzo G2): i prezzi arrivano solo da «Importa listino»; qui si mostrano, con la data dell'importazione. */
function listsOf(p:Product){return productPriceLists(p);}
const dayText=(d:string)=>d.split('-').reverse().join('/');
function PricesBlock({state,product,unit}:{state:State;product:Product;unit:string}) {
  const lists=listsOf(product);const keys=PRICE_LISTS.filter(k=>lists[k]!==undefined);const fresh=priceFreshness(state,product,todayRome());
  const toFix=state.priceListToFix?.rows.find(r=>r.code.toUpperCase()===product.code.toUpperCase());
  return <div className="listino-prices">{toFix&&<p className="row-flag stop listino-tofix-flag">Da sistemare nel listino del {dayText(state.priceListToFix!.at)}: {toFix.text}</p>}<p className="listino-prices-head">{fresh.at?<>Da TeamSystem, aggiornato al {dayText(fresh.at)}</>:keys.length?<>Prezzi inseriti prima dell’importazione da TeamSystem</>:<>Nessun prezzo: arriva con «Importa listino»</>}{fresh.stale&&<span className="row-flag warn">Prezzo non aggiornato: l’articolo non era nell’ultimo listino importato</span>}{fresh.old&&<span className="row-flag warn">Listino vecchio di {fresh.days} giorni: importalo di nuovo</span>}</p>
    {keys.length>0&&<div className="catalog-detail-prices">{keys.map(k=><div key={k}><span>{priceListName(state,Number(k))}</span><b>{price(lists[k])}</b><small>per {unit}</small></div>)}</div>}
    {(product.vatRate!=null||product.tsUnit)&&<p className="catalog-section-hint">{product.vatRate!=null?`IVA ${String(product.vatRate).replace('.',',')}%`:''}{product.vatRate!=null&&product.tsUnit?' · ':''}{product.tsUnit?`unità in TeamSystem ${product.tsUnit}`:''}. Prezzi IVA esclusa, sconti dei clienti esclusi.</p>}
  </div>;
}

export default function CatalogPanel({state,busy,disabled,onAction,onReceive,createRequested,onCreateRequestHandled,saveError,onClearError,focusRequest,onFocusHandled,canEdit=true}:Props) {
  const [query,setQuery]=useState('');
  const [category,setCategory]=useState('');
  const [kindFilter,setKindFilter]=useState<''|Product['kind']>('');
  const [lowOnly,setLowOnly]=useState(false);
  const [suggestionsOpen,setSuggestionsOpen]=useState(false);
  const [activeSuggestion,setActiveSuggestion]=useState(-1);
  const [dialog,setDialog]=useState<Dialog>(null);
  const [draft,setDraft]=useState<Draft>(draftOf());
  const [localError,setLocalError]=useState('');
  const [working,setWorking]=useState(false);
  const [actionFailed,setActionFailed]=useState(false);
  const [imported,setImported]=useState<{products:ProductInput[];warnings:string[]}|null>(null);
  const [filename,setFilename]=useState('');
  const [importMode,setImportMode]=useState<'skip'|'update'>('skip');
  const [showAllImport,setShowAllImport]=useState(false);
  const [listinoOpen,setListinoOpen]=useState(false);
  const [shownList,setShownList]=useState<PriceListKey>(()=>String(defaultPriceList(state)) as PriceListKey);
  const dialogRef=useRef<HTMLElement>(null);
  const searchRef=useRef<HTMLInputElement>(null);
  const focusField=useRef<string|null>(null);
  const uploadSequence=useRef(0);
  const lock=busy||working;
  /** Interruttore del listino spento = prezzi come su main 8e04a3f (lib/catalog-legacy-prices.ts). */
  const mode=catalogPriceMode(state);
  const lockRef=useRef(lock);lockRef.current=lock;
  const categories=useMemo(()=>[...new Set(state.products.map(p=>p.category||'').filter(Boolean))].sort((a,b)=>a.localeCompare(b,'it')), [state.products]);
  const words=normalize(query).split(/\s+/).filter(Boolean);
  const stockAll=useMemo(()=>stockIndex(state),[state]);
  const isLow=(p:Product)=>p.minStock>0&&stockAll.totals(p.id).available<p.minStock;
  const matches=useMemo(()=>state.products.filter(p=>{
    if(category&&p.category!==category)return false;
    if(kindFilter&&p.kind!==kindFilter)return false;
    if(lowOnly&&!(p.minStock>0&&stockAll.totals(p.id).available<p.minStock))return false;
    const related=state.lots.filter(l=>l.productId===p.id).map(l=>l.code).join(' ');
    const text=normalize(`${p.code} ${p.name} ${related}`);
    return words.every(word=>text.includes(word));
  }).sort((a,b)=>a.name.localeCompare(b.name,'it')), [state.products,state.lots,query,category,kindFilter,lowOnly,stockAll]); // eslint-disable-line react-hooks/exhaustive-deps
  const suggestions=matches.slice(0,6);
  const selected=dialog?.id?state.products.find(p=>p.id===dialog.id):undefined;
  const selectedLots=selected?state.lots.filter(l=>l.productId===selected.id):[];
  const stock=stockAll;
  const selectedTotals=selected?stock.totals(selected.id):null;
  const lockReason=selected?productLockReason(state,selected):null;const referenced=lockReason!==null;
  const dirty=dialog?.mode==='new'?JSON.stringify(draft)!==JSON.stringify(draftOf()):dialog?.mode==='edit'&&selected?JSON.stringify(draft)!==JSON.stringify(draftOf(selected)):false;
  const unitLabel=draft.unit.trim()||'unità';
  const existingCodes=new Set(state.products.map(p=>p.code.toLocaleUpperCase('it')));
  const existingImport=imported?.products.filter(p=>existingCodes.has(p.code.toLocaleUpperCase('it'))).length??0;
  const newImport=(imported?.products.length??0)-existingImport;
  const toSave=importMode==='skip'?newImport:imported?.products.length??0;
  const canImport=!!imported&&toSave>0&&state.products.length+newImport<=350;
  const importLists=PRICE_LISTS.filter(k=>imported?.products.some(p=>p.priceLists?.[k]!==undefined));
  const error=localError||saveError||(actionFailed?'Il salvataggio non è stato confermato. I dati inseriti sono ancora disponibili: controlla e riprova.':'');

  function open(mode:NonNullable<Dialog>['mode'],p?:Product) { onClearError?.();setActionFailed(false);setLocalError('');setSuggestionsOpen(false);setActiveSuggestion(-1);if(mode==='new'||mode==='edit')setDraft(draftOf(p));if(mode==='import'){setImported(null);setFilename('');setImportMode('skip');setShowAllImport(false);}setDialog({mode,id:p?.id}); }
  function close() { if(lock)return;uploadSequence.current++;setDialog(null);setLocalError(''); }
  useEffect(()=>{if(createRequested){if(canEdit)open('new');onCreateRequestHandled?.();}},[createRequested]);
  // Deferred to the next microtask: the request comes from the global search, not from this render.
  useEffect(()=>{if(!focusRequest)return;let live=true;queueMicrotask(()=>{if(!live)return;onFocusHandled?.();const p=focusRequest.id?state.products.find(x=>x.id===focusRequest.id):state.products.find(x=>x.code===focusRequest.code);setQuery(focusRequest.code);if(!p)return;if(focusRequest.campo&&canEdit){focusField.current=focusRequest.campo;open('edit',p);}else open('details',p);});return()=>{live=false;};},[focusRequest?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{
    if(!dialog)return;
    const before=document.activeElement as HTMLElement|null;
    const el=dialogRef.current;
    const fields=()=>Array.from(el?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href]')??[]).filter(x=>x.getClientRects().length>0);
    const wanted=focusField.current;focusField.current=null;
    (( wanted?el?.querySelector<HTMLElement>(`[data-campo="${wanted}"]`):null)??el?.querySelector<HTMLElement>('[data-autofocus]')??fields()[0]??el)?.focus();
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){e.preventDefault();if(!lockRef.current){setDialog(null);setLocalError('');}return;}
      if(e.key!=='Tab')return;
      const list=fields(),first=list[0],last=list[list.length-1];if(!first){e.preventDefault();return;}
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
    };
    document.addEventListener('keydown',key);const old=document.body.style.overflow;document.body.style.overflow='hidden';
    return()=>{document.removeEventListener('keydown',key);document.body.style.overflow=old;before?.focus();};
  },[dialog?.mode,dialog?.id]);
  function changePrice(list:LegacyList,value:string) {setDraft(d=>({...d,prices:{...d.prices,[list]:value}}));}
  function change<K extends keyof Draft>(key:K,value:Draft[K]) {setDraft(d=>({...d,[key]:value,...(key==='unit'&&String(value).trim().toUpperCase()==='CRT'?{unitsPerBox:'1'}:{})}));}
  async function saveProduct(e:FormEvent) {
    e.preventDefault();if(lock||disabled)return;onClearError?.();setActionFailed(false);setLocalError('');
    try {
      const p:ProductInput={code:draft.code.trim(),name:draft.name.trim(),category:draft.category.trim(),kind:draft.kind,unit:draft.unit.trim(),unitsPerBox:Number(draft.unitsPerBox),minStock:Number(draft.minStock),ean:draft.ean.replace(/\s+/g,''),piecesPerCarton:optionalNumber(draft.piecesPerCarton),pieceWeightG:optionalNumber(draft.pieceWeightG),shelfLifeMonths:optionalNumber(draft.shelfLifeMonths),labelDescription:draft.labelDescription.trim(),ingredients:draft.ingredients.trim(),storage:draft.storage.trim(),...palletInput(draft.kind,draft.cartonsPerLayer,draft.layersPerPallet),...(mode.legacy?legacyPriceInput(state,draft.prices):{})} as ProductInput;
      if(!p.code||!p.name||!p.unit)throw new Error('Compila codice, descrizione e unità di misura.');
      if(!Number.isSafeInteger(p.unitsPerBox)||p.unitsPerBox<1||!Number.isSafeInteger(p.minStock)||p.minStock<0)throw new Error('Unità per cartone e scorta minima devono essere numeri interi validi.');
      const ok=await onAction(dialog?.mode==='edit'&&selected?{type:'product.update',productId:selected.id,product:p}:{type:'product.add',product:p},dialog?.mode==='edit'?'Prodotto aggiornato':'Prodotto aggiunto al catalogo');
      if(ok){setDialog(null);}else setActionFailed(true);
    }catch(e){setLocalError(e instanceof Error?e.message:'Impossibile salvare il prodotto.');}
  }
  async function readFile(file?:File) {
    if(!file||lock)return;onClearError?.();setActionFailed(false);const request=++uploadSequence.current;setWorking(true);setLocalError('');setImported(null);setFilename(file.name);
    try{const result=await readCatalogFile(file);if(request===uploadSequence.current)setImported(result);}catch(e){if(request===uploadSequence.current)setLocalError(e instanceof Error?e.message:'Non riesco a leggere questo file.');}finally{if(request===uploadSequence.current)setWorking(false);}
  }
  async function runImport() {
    if(lock||disabled||!imported||!canImport)return;onClearError?.();setActionFailed(false);setLocalError('');
    const ok=await onAction({type:'product.import',products:imported.products,mode:importMode},`Catalogo importato: ${newImport} nuovi prodotti${importMode==='update'?`, ${existingImport} aggiornati`:''}`);
    if(ok){setDialog(null);setQuery('');setCategory('');}else setActionFailed(true);
  }
  const filtered=!!(query||category||kindFilter||lowOnly);
  async function download(kind:'catalog'|'template') {if(lock)return;onClearError?.();setActionFailed(false);setWorking(true);setLocalError('');try{if(kind==='catalog')await exportCatalog(filtered?matches:state.products,{scope:filtered?'filtered':'all'});else await downloadCatalogTemplate();}catch(e){setLocalError(e instanceof Error?e.message:'Esportazione non riuscita. Riprova.');}finally{setWorking(false);}}
  function showProduct(p:Product){open('details',p);}

  return <section className="catalog-panel" aria-label="Catalogo prodotti">
    <div className="catalog-heading">
      <div className="catalog-heading-copy"><span className="catalog-heading-icon"><Package size={24}/></span><div><h2>Catalogo <span>{state.products.length}</span></h2><p>Codici, listini e disponibilità. Apri un codice per la scheda completa.</p></div></div>
      <div className="catalog-actions">{mode.importList&&canEdit&&<button className="button secondary" onClick={()=>{onClearError?.();setListinoOpen(true);}} disabled={disabled||lock}><FileSpreadsheet size={17}/>Importa listino</button>}{canEdit&&<button className="button secondary" onClick={()=>open('import')} disabled={disabled||lock}><Upload size={17}/>Importa</button>}<button className="button secondary" onClick={()=>download('catalog')} disabled={disabled||lock||!state.products.length}><Download size={17}/>{filtered?`Esporta ${matches.length} filtrati`:'Esporta Excel'}</button>{canEdit&&<button className="button primary" onClick={()=>open('new')} disabled={disabled||lock}><Plus size={18}/>Nuovo prodotto</button>}</div>
    </div>
    {!dialog&&error&&<div className="catalog-error" role="alert"><CircleAlert size={19}/><span>{error}</span></div>}
    {canEdit&&<ToFixBox state={state}/>}
    <div className="catalog-searchbar">
      <div className="catalog-search-area" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setSuggestionsOpen(false);}}>
        <div className="catalog-search-input"><Search size={21}/><input ref={searchRef} value={query} onChange={e=>{setQuery(e.target.value);setSuggestionsOpen(true);setActiveSuggestion(-1);}} onFocus={()=>setSuggestionsOpen(true)} placeholder="Cerca per codice, descrizione o lotto…" aria-label="Cerca prodotti per codice, descrizione o lotto" role="combobox" aria-expanded={!!query&&suggestionsOpen&&suggestions.length>0} aria-controls="catalog-suggestions" aria-autocomplete="list" aria-activedescendant={suggestionsOpen&&activeSuggestion>=0?`catalog-suggestion-${activeSuggestion}`:undefined} onKeyDown={e=>{if(e.key==='Escape'){setSuggestionsOpen(false);setActiveSuggestion(-1);}if(e.key==='ArrowDown'&&suggestions.length){e.preventDefault();setSuggestionsOpen(true);setActiveSuggestion(i=>(i+1)%suggestions.length);}if(e.key==='ArrowUp'&&suggestions.length){e.preventDefault();setSuggestionsOpen(true);setActiveSuggestion(i=>(i-1+suggestions.length)%suggestions.length);}if(e.key==='Enter'&&suggestionsOpen&&activeSuggestion>=0&&suggestions[activeSuggestion]){e.preventDefault();showProduct(suggestions[activeSuggestion]);}}}/>{query&&<button className="icon-button" onClick={()=>{setQuery('');setActiveSuggestion(-1);searchRef.current?.focus();}} aria-label="Cancella ricerca"><X size={17}/></button>}</div>
        {!!query&&suggestionsOpen&&suggestions.length>0&&<div className="catalog-suggestions" id="catalog-suggestions" role="listbox" aria-label="Prodotti suggeriti"><div className="catalog-suggestions-title">Apri una scheda prodotto</div>{suggestions.map((p,i)=>{const lot=state.lots.find(l=>l.productId===p.id&&normalize(l.code).includes(normalize(query)));return <button key={p.id} id={`catalog-suggestion-${i}`} type="button" role="option" aria-selected={i===activeSuggestion} onClick={()=>showProduct(p)} className={i===activeSuggestion?'selected':''}><span className="catalog-suggestion-code">{p.code}</span><span><b>{p.name}</b><small>{lot?`Lotto ${lot.code}`:p.category||kindNames[p.kind]}</small></span><ChevronRight size={17}/></button>;})}</div>}
      </div>
      {!mode.legacy&&canEdit&&<label className="catalog-filter"><span>Prezzi del listino</span><select value={shownList} onChange={e=>setShownList(e.target.value as PriceListKey)} aria-label="Listino dei prezzi mostrati in tabella">{PRICE_LISTS.map(k=><option key={k} value={k}>{k} · {priceListName(state,Number(k))}</option>)}</select></label>}
      <label className="catalog-filter"><span>Categoria</span><select value={category} onChange={e=>{setCategory(e.target.value);setActiveSuggestion(-1);setSuggestionsOpen(false);}} aria-label="Filtra prodotti per categoria"><option value="">Tutte le categorie</option>{categories.map(c=><option key={c} value={c}>{c}</option>)}</select></label>
    </div>
    <div className="catalog-filters">
      <div className="tabs" role="group" aria-label="Filtra per tipologia">{([['','Tutte le tipologie'],['finished','Prodotti finiti'],['raw','Materie prime'],['packaging','Imballaggi']] as const).map(([k,label])=><button key={k} type="button" className={'tab '+(kindFilter===k?'active':'')} aria-pressed={kindFilter===k} onClick={()=>setKindFilter(k)}>{label}<span>{k?state.products.filter(p=>p.kind===k).length:state.products.length}</span></button>)}</div>
      <label className="check-label toggle-label"><input type="checkbox" checked={lowOnly} onChange={e=>setLowOnly(e.target.checked)}/>Solo sotto scorta <span className="chip amber plain">{state.products.filter(isLow).length}</span></label>
    </div>
    <div className="catalog-results"><span aria-live="polite"><b>{matches.length}</b> {matches.length===1?'prodotto':'prodotti'}{filtered?` su ${state.products.length}`:' nel catalogo'}</span><span>Risultati aggiornati mentre scrivi</span>{filtered&&<button className="text-button" onClick={()=>{setQuery('');setCategory('');setKindFilter('');setLowOnly(false);setSuggestionsOpen(false);}}>Azzera filtri</button>}</div>
    {matches.length>0?<div className="catalog-table-scroll"><table className="catalog-table"><caption className="sr-only">{mode.legacy?'Catalogo con codici, descrizioni, categorie, unità e tre listini':'Catalogo con codici, descrizioni, categorie, unità, prezzi del listino scelto e disponibilità'}</caption><thead><tr><th>Codice</th><th>Articolo</th>{mode.legacy?LEGACY_LISTS.map(l=><th key={l} className="catalog-price">{legacyLabel(state,l)}</th>):canEdit&&<th className="catalog-price">Listino {shownList}<br/>{priceListName(state,Number(shownList))}</th>}<th className="catalog-price">Disponibili</th><th><span className="sr-only">Azioni</span></th></tr></thead><tbody>{matches.map(p=>{const totals=stock.totals(p.id);const hasLots=state.lots.some(l=>l.productId===p.id);const tone=!hasLots?'':p.minStock>0&&totals.available<p.minStock?(totals.available===0?'stop':'warn'):'';const fill=p.minStock>0?Math.min(100,Math.round(totals.available/(p.minStock*2)*100)):totals.available>0?100:0;return <tr key={p.id}><td><button className="catalog-code" onClick={()=>showProduct(p)} aria-label={`Apri scheda ${p.code}`}>{p.code}</button></td><td><button className="catalog-product-name" onClick={()=>showProduct(p)}>{p.name}</button><div className="catalog-product-meta">{p.category?<span className="catalog-category">{p.category}</span>:<span>Senza categoria</span>}<span>{kindNames[p.kind]}</span><span>U.m. {p.unit}</span></div></td>{mode.legacy?LEGACY_LISTS.map(l=>{const v=p[legacyField(l)];return <td key={l} data-label={legacyLabel(state,l)} title={legacyLabel(state,l)} className={'catalog-price '+(v==null?'catalog-price-empty':'')}>{price(v)}</td>;}):canEdit&&(()=>{const v=listsOf(p)[shownList];const fresh=priceFreshness(state,p,todayRome());return <td data-label={`Listino ${shownList}`} className={'catalog-price '+(v===undefined?'catalog-price-empty':'')}>{price(v)}{v!==undefined&&(fresh.stale||fresh.old)&&<small className="row-flag warn">{fresh.stale?'Non aggiornato':'Listino vecchio'}</small>}</td>;})()}<td className="catalog-price catalog-stock" data-label="Disponibili">{hasLots?<span className="qty"><span className={'meter '+tone} aria-hidden="true"><span style={{width:fill+'%'}}/></span><span>{count(totals.available)} {p.unit}</span></span>:'—'}{!hasLots?<small>Nessun lotto</small>:tone?<small>{tone==='stop'?'Esaurito':'Sotto scorta'}: minimo {count(p.minStock)}</small>:null}</td><td className="catalog-actions-cell"><div className="catalog-row-actions">{canEdit&&<button type="button" className="catalog-edit-button icon-only" aria-label={`Modifica prodotto ${p.code}`} title="Modifica" disabled={disabled||lock} onClick={()=>open('edit',p)}><Pencil size={15}/></button>}<button type="button" className="catalog-detail-button" aria-label={`Scheda ${p.code}`} onClick={()=>showProduct(p)}>Scheda<ChevronRight size={16}/></button></div></td></tr>;})}</tbody></table></div>:<div className="catalog-empty"><span><Package size={32}/></span><h3>{state.products.length?'Nessun prodotto trovato':'Inizia dal tuo catalogo'}</h3><p>{state.products.length?'Prova con una parte della descrizione, il codice o un lotto registrato.':'Importa un file Excel o CSV, oppure aggiungi il primo prodotto manualmente.'}</p>{!state.products.length&&canEdit&&<button className="button primary" disabled={disabled||lock} onClick={()=>open('import')}><Upload size={17}/>Importa prodotti</button>}</div>}
    <div className="catalog-footnote"><span><Tag size={15}/>{mode.legacy?'Listini in euro per unità di misura indicata. “—” significa prezzo non inserito.':canEdit?<>Prezzi in euro per unità di misura, IVA esclusa, da «Importa listino». “—” significa prezzo non inserito.</>:'Codici e disponibilità aggiornati dai movimenti di magazzino.'}</span><span>Giacenze aggiornate dai movimenti di magazzino.</span></div>

    {dialog&&<div className="modal-backdrop catalog-modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)close();}}><section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="catalog-dialog-title" className={'modal catalog-modal '+(dialog.mode==='import'?'catalog-modal-import':'')}>
      <header><div><h2 id="catalog-dialog-title">{dialog.mode==='new'?'Nuovo prodotto':dialog.mode==='edit'?'Modifica prodotto':dialog.mode==='import'?'Importa il tuo catalogo':'Scheda prodotto'}</h2><p>{dialog.mode==='import'?'Carica il file, controlla i dati e conferma l’importazione.':dialog.mode==='details'?selected?.code:'Tutte le informazioni dell’articolo in un’unica scheda.'}</p></div><button type="button" className="modal-close" onClick={close} disabled={lock} aria-label="Chiudi scheda prodotti"><X size={20}/></button></header>
      {error&&<div className="catalog-error" role="alert"><CircleAlert size={20}/><span>{error}</span></div>}
      {(dialog.mode==='new'||dialog.mode==='edit')&&<form onSubmit={saveProduct} className="product-form" autoComplete="off">
        <fieldset className="catalog-form-fields" disabled={lock||disabled}>
        {dialog.mode==='edit'&&selected&&<div className="product-summary"><span className="product-summary-code">{selected.code}</span><div><b>{selected.name}</b><span>{kindNames[selected.kind]}, {selected.unit}{selected.category?`, ${selected.category}`:''}</span></div><dl><div><dt>Disponibili</dt><dd>{count(stock.totals(selected.id).available)} {selected.unit}</dd></div><div><dt>Lotti</dt><dd>{selectedLots.length}</dd></div></dl></div>}
        {referenced&&<div className="catalog-info lock-info"><Lock size={16} aria-hidden="true"/><span>{lockReason==='ordine'?<>L’articolo è da produrre in un ordine aperto: <b>codice, tipologia, unità e confezionamento</b> restano bloccati finché l’ordine non è annullato; quando la merce viene prodotta restano bloccati per sempre.</>:<>L’articolo è già stato usato (lotti, lavorazioni o un «da produrre» registrato prima di questa versione): <b>codice, tipologia, unità e confezionamento</b> restano bloccati per non cambiare lo storico.</>} Puoi aggiornare descrizione, categoria, scorta minima e pedana.</span></div>}
        <section className="form-section"><div className="form-section-head"><h3><Hash size={16} aria-hidden="true"/>Identificazione</h3><p>Come compare su etichette, documenti e ricerca.</p></div><div className="form-section-body form-grid">
          <Field label={referenced?'Codice articolo (bloccato)':'Codice articolo *'} hint="Testo: gli zeri iniziali restano."><input data-autofocus data-campo="code" value={draft.code} maxLength={80} required readOnly={referenced} onChange={e=>change('code',e.target.value)} autoComplete="off" spellCheck={false} placeholder="Es. 00123"/></Field>
          <Field label="Categoria commerciale"><input value={draft.category} maxLength={120} onChange={e=>change('category',e.target.value)} list="catalog-categories" placeholder="Scegli o scrivi…"/><datalist id="catalog-categories">{categories.map(c=><option key={c} value={c}/>)}</datalist></Field>
          <Field label="Descrizione *" wide><textarea rows={2} value={draft.name} maxLength={160} required onChange={e=>change('name',e.target.value)} placeholder="Nome e formato, es. Cornetto vuoto 50 × 45 g"/></Field>
          <fieldset className="field span-2 segmented-field" disabled={referenced}><legend>{referenced?'Tipologia (bloccata)':'Tipologia'}</legend><div className="segmented" role="radiogroup">{Object.entries(kindNames).map(([key,label])=><label key={key} className={draft.kind===key?'active':''}><input type="radio" name="product-kind" value={key} checked={draft.kind===key} onChange={()=>change('kind',key as Draft['kind'])}/>{label}</label>)}</div></fieldset>
        </div></section>
        <section className="form-section"><div className="form-section-head"><h3><Ruler size={16} aria-hidden="true"/>Unità e confezionamento</h3><p>Le giacenze si contano in questa unità. CRT significa cartoni.</p></div><div className="form-section-body form-grid">
          <Field label={referenced?'Unità di misura (bloccata)':'Unità di misura *'}><input value={draft.unit} required maxLength={40} readOnly={referenced} onChange={e=>change('unit',e.target.value)} list="catalog-units" spellCheck={false}/><datalist id="catalog-units"><option value="CRT"/><option value="PZ"/><option value="KG"/></datalist>{!referenced&&<span className="quick-units">{['CRT','PZ','KG'].map(u=><button key={u} type="button" className={'chip '+(draft.unit.trim().toUpperCase()===u?'green':'gray')} onClick={()=>change('unit',u)}>{u}</button>)}</span>}</Field>
          <Field label={referenced?'Unità per cartone (bloccata)':'Unità per cartone *'} hint={draft.unit.trim().toUpperCase()==='CRT'?'Con CRT un cartone è 1 unità di magazzino.':`Quante ${unitLabel} contiene un cartone.`}><input value={draft.unitsPerBox} type="number" inputMode="numeric" min="1" max="1000000000" step="1" required readOnly={referenced||draft.unit.trim().toUpperCase()==='CRT'} onChange={e=>change('unitsPerBox',e.target.value)}/></Field>
          <Field label="Scorta minima" hint={`In ${unitLabel}. Zero disattiva l’avviso di sotto scorta.`}><div className="unit-input"><input value={draft.minStock} type="number" inputMode="numeric" min="0" max="1000000000" step="1" required onChange={e=>change('minStock',e.target.value)}/><span>{unitLabel}</span></div></Field>
          {draft.kind==='finished'&&<>
            <Field label="Cartoni per strato" hint={`Vuoto = ${DEFAULT_CARTONS_PER_LAYER}.`}><div className="unit-input"><input value={draft.cartonsPerLayer} type="number" inputMode="numeric" min="1" max="99" step="1" placeholder={String(DEFAULT_CARTONS_PER_LAYER)} onChange={e=>change('cartonsPerLayer',e.target.value)}/><span>cartoni</span></div></Field>
            <Field label="Strati per pedana" hint={`Vuoto = ${DEFAULT_LAYERS_PER_PALLET}.`}><div className="unit-input"><input value={draft.layersPerPallet} type="number" inputMode="numeric" min="1" max="30" step="1" placeholder={String(DEFAULT_LAYERS_PER_PALLET)} onChange={e=>change('layersPerPallet',e.target.value)}/><span>strati</span></div></Field>
            <p className="form-help span-2 pallet-help" aria-live="polite">1 pedana = {palletText(Number(draft.cartonsPerLayer)||null,Number(draft.layersPerPallet)||null)}{!draft.cartonsPerLayer.trim()&&!draft.layersPerPallet.trim()?' (regola di base: da verificare in cella)':''}.</p>
          </>}
        </div></section>
        {mode.legacy?<section className="form-section"><div className="form-section-head"><h3><Tag size={16} aria-hidden="true"/>Listini</h3><p>Euro per {unitLabel}, fino a 3 decimali. Vuoto significa prezzo non inserito; 0 è un prezzo.</p></div><div className="form-section-body catalog-price-fields">{LEGACY_LISTS.map(l=><Field key={l} label={legacyLabel(state,l)}><div className="catalog-money-input"><span>€</span><input value={draft.prices[l]} inputMode="decimal" onChange={e=>changePrice(l,e.target.value)} placeholder="Non inserito" aria-label={legacyLabel(state,l)}/><small>/ {unitLabel}</small></div></Field>)}</div></section>:<section className="form-section"><div className="form-section-head"><h3><Tag size={16} aria-hidden="true"/>Listini</h3><p>Prezzi, IVA e unità di TeamSystem non si cambiano da qui: arrivano con «Importa listino». Un prezzo diverso per un solo ordine si cambia nell’ordine.</p></div><div className="form-section-body">{dialog.mode==='edit'&&selected?<PricesBlock state={state} product={selected} unit={selected.unit}/>:<p className="form-help">L’articolo nuovo nasce senza prezzi: li porta la prossima importazione del listino.</p>}</div></section>}
        {draft.kind==='finished'&&<section className="form-section"><div className="form-section-head"><h3><Barcode size={16} aria-hidden="true"/>Etichetta del cartone</h3><p>Dati stampati sull’etichetta. Lotto e scadenza si calcolano da soli alla produzione.</p></div><div className="form-section-body label-form">
          <div className="form-grid">
            <Field label="EAN (sotto il codice a barre)" hint="13 cifre, controllate. Il lettore in produzione riconosce anche questo codice."><input value={draft.ean} inputMode="numeric" maxLength={16} onChange={e=>change('ean',e.target.value)} placeholder="Es. 8000000004642" spellCheck={false}/></Field>
            <Field label="Durata (mesi)" hint={`Scadenza = data di produzione + mesi. Vuoto = ${DEFAULT_SHELF_LIFE_MONTHS}.`}><div className="unit-input"><input value={draft.shelfLifeMonths} type="number" inputMode="numeric" min="1" max="120" step="1" onChange={e=>change('shelfLifeMonths',e.target.value)} placeholder={String(DEFAULT_SHELF_LIFE_MONTHS)}/><span>mesi</span></div></Field>
            <Field label="Pezzi per cartone"><div className="unit-input"><input value={draft.piecesPerCarton} type="number" inputMode="numeric" min="1" step="1" onChange={e=>change('piecesPerCarton',e.target.value)} placeholder="Es. 50"/><span>pezzi</span></div></Field>
            <Field label="Peso di un pezzo" hint={draft.piecesPerCarton&&draft.pieceWeightG?`Peso netto del cartone: ${count(Number(draft.piecesPerCarton)*Number(draft.pieceWeightG))} g`:'Il peso netto del cartone si calcola da solo.'}><div className="unit-input"><input value={draft.pieceWeightG} type="number" inputMode="numeric" min="1" step="1" onChange={e=>change('pieceWeightG',e.target.value)} placeholder="Es. 90"/><span>g</span></div></Field>
            <Field label="Descrizione in etichetta" wide><input value={draft.labelDescription} maxLength={160} onChange={e=>change('labelDescription',e.target.value)} placeholder="Es. Prodotto da forno crudo congelato"/></Field>
            <Field label="Ingredienti e allergeni" wide hint="Allergeni in MAIUSCOLO, come sull’etichetta."><textarea rows={3} value={draft.ingredients} maxLength={700} onChange={e=>change('ingredients',e.target.value)}/></Field>
            <Field label="Conservazione e uso" wide><textarea rows={2} value={draft.storage} maxLength={250} onChange={e=>change('storage',e.target.value)} placeholder="Es. Conservare a −18 °C…"/></Field>
          </div>
          <LabelPreview product={{code:draft.code||'—',name:draft.name||'Descrizione articolo',ean:/^(\d{8}|\d{13})$/.test(draft.ean.replace(/\s+/g,''))?draft.ean.replace(/\s+/g,''):undefined,piecesPerCarton:Number(draft.piecesPerCarton)||undefined,pieceWeightG:Number(draft.pieceWeightG)||undefined,shelfLifeMonths:Number(draft.shelfLifeMonths)||undefined,labelDescription:draft.labelDescription,ingredients:draft.ingredients,storage:draft.storage}} lotCode={productionLot(todayRome())} expiry={productionExpiry(todayRome(),Number(draft.shelfLifeMonths)||DEFAULT_SHELF_LIFE_MONTHS)} settings={state.settings}/>
        </div></section>}
        </fieldset><footer><span className="dirty-note" aria-live="polite">{dirty?'Modifiche non salvate':''}</span><button type="button" className="button secondary" onClick={close} disabled={lock}>Annulla</button><button type="submit" className="button primary" disabled={disabled||lock}><Check size={18}/>{busy?'Salvataggio…':dialog.mode==='edit'?'Salva modifiche':'Crea prodotto'}</button></footer>
      </form>}
      {dialog.mode==='details'&&selected&&<><div className="catalog-detail-title"><span className="catalog-category">{selected.category||'Senza categoria'}</span><h3>{selected.name}</h3><span className="catalog-detail-type">{kindNames[selected.kind]} · {selected.unit}</span></div>{mode.legacy?<div className="catalog-detail-prices">{LEGACY_LISTS.map(l=><div key={l}><span>{legacyLabel(state,l)}</span><b>{price(selected[legacyField(l)])}</b><small>per {selected.unit}</small></div>)}</div>:canEdit&&<PricesBlock state={state} product={selected} unit={selected.unit}/>}<dl className="catalog-detail-facts"><div><dt>Codice</dt><dd className="mono">{selected.code}</dd></div><div><dt>Unità per cartone</dt><dd>{count(selected.unitsPerBox)} {selected.unit}</dd></div><div><dt>Scorta minima</dt><dd>{selected.minStock?`${count(selected.minStock)} ${selected.unit}`:'Non impostata'}</dd></div>{selected.kind==='finished'&&<div><dt>Pedana</dt><dd>{palletText(selected.cartonsPerLayer,selected.layersPerPallet)}{selected.cartonsPerLayer==null&&selected.layersPerPallet==null?' (regola di base)':''}</dd></div>}</dl>{selected.kind==='finished'&&<div className="catalog-detail-label"><div className="catalog-section-label"><Barcode size={18}/> Etichetta del cartone <small>{selected.ean?`EAN ${selected.ean}`:'EAN non indicato'}</small></div><LabelPreview product={selected} lotCode={productionLot(todayRome())} expiry={productionExpiry(todayRome(),selected.shelfLifeMonths??DEFAULT_SHELF_LIFE_MONTHS)} settings={state.settings}/></div>}<div className="catalog-section-label"><Layers3 size={18}/> Lotti e disponibilità <small>{selectedLots.length} lotti</small></div>{selectedLots.length?<><div className="catalog-stock-summary"><span>Presenti <b>{count(selectedTotals!.present)} {selected.unit}</b></span><span>Prenotati <b>{count(selectedTotals!.reserved)} {selected.unit}</b></span><span>Disponibili <b>{count(selectedTotals!.available)} {selected.unit}</b></span></div><div className="catalog-detail-lots"><table className="catalog-table"><thead><tr><th>Lotto / ubicazione</th><th>Scadenza</th><th className="catalog-price">Presenti</th><th className="catalog-price">Prenotati</th><th className="catalog-price">Bloccati</th><th className="catalog-price">Disponibili</th></tr></thead><tbody>{selectedLots.map(l=><tr key={l.id}><td><b>{l.code}</b><small>{l.area}</small></td><td>{l.expiry?l.expiry.split('-').reverse().join('/'):'—'}</td><td className="catalog-price">{count(l.quantity)}</td><td className="catalog-price">{count(stock.lot(l.id).reserved)}</td><td className="catalog-price">{count(l.blocked)}</td><td className="catalog-price"><b>{count(stock.lot(l.id).available)}</b></td></tr>)}</tbody></table></div><p className="catalog-section-hint">Quantità in {selected.unit}. Il disponibile esclude merce prenotata, bloccata o scaduta.</p></>:<div className="catalog-no-lots"><Package size={23}/><div><b>Nessuna giacenza registrata</b><p>Il prodotto è nel catalogo. Registra un’entrata per aggiungere quantità, lotto, scadenza e ubicazione.</p></div></div>}<footer>{canEdit&&<button className="button secondary" disabled={disabled||lock} onClick={()=>open('edit',selected)}><Pencil size={17}/>Modifica prodotto</button>}<button className="button primary" disabled={disabled||lock} onClick={()=>{setDialog(null);onReceive(selected.id);}}><ArrowDownToLine size={18}/>Registra entrata</button></footer></>}
      {dialog.mode==='import'&&<><div className="catalog-upload-box"><FileSpreadsheet size={36}/><div><h3>{filename||'Scegli un file Excel o CSV'}</h3><p>{working?'Lettura e controllo del file…':'Formato .xlsx o .csv · massimo 5 MB · fino a 350 prodotti'}</p></div><label className={'button primary '+(lock?'catalog-file-disabled':'')}><Upload size={17}/>{filename?'Cambia file':'Scegli file'}<input type="file" accept=".xlsx,.csv" disabled={lock||disabled} aria-label="Seleziona file prodotti Excel o CSV" onChange={e=>{readFile(e.target.files?.[0]);e.target.value='';}}/></label></div><button className="text-button catalog-template" onClick={()=>download('template')} disabled={lock}><Download size={16}/>Scarica modello Excel</button><p className="catalog-section-hint">Questo è il modello del gestionale; per il file di TeamSystem usa «Importa listino». Le intestazioni riconosciute sono: Categoria, Cod., Descrizione, U.m., Listino 1…Listino 8, Tipologia, Unità per cartone, Scorta minima, Cartoni per strato e Strati per pedana (vuoti = 9 × 6). L’importazione riguarda il catalogo; i saldi si registrano nelle entrate.</p>
      {imported&&<><div className="catalog-import-counts"><div><strong>{imported.products.length}</strong><span>Prodotti letti</span></div><div><strong>{newImport}</strong><span>Nuovi prodotti</span></div><div><strong>{existingImport}</strong><span>Codici già presenti</span></div></div>{imported.warnings.length>0&&<div className="catalog-import-warnings"><b>Da sapere prima di importare</b><ul>{imported.warnings.map((warning,i)=><li key={i}>{warning}</li>)}</ul></div>}{existingImport>0&&<fieldset className="catalog-import-mode"><legend>Per i codici già presenti</legend><label><input type="radio" name="import-mode" checked={importMode==='skip'} onChange={()=>setImportMode('skip')} disabled={lock}/><span><b>Mantieni i prodotti esistenti</b><small>Aggiungi soltanto i {newImport} nuovi prodotti.</small></span></label><label><input type="radio" name="import-mode" checked={importMode==='update'} onChange={()=>setImportMode('update')} disabled={lock}/><span><b>Aggiorna i prodotti esistenti</b><small>Sostituisce i dati con quelli del file, compresi prezzi e campi vuoti (una cella vuota della pedana torna a 9 × 6). Lotti e movimenti restano collegati.</small></span></label></fieldset>}{state.products.length+newImport>350&&<div className="catalog-error" role="alert">Il catalogo arriverebbe a {state.products.length+newImport} prodotti. Il limite attuale è 350: riduci il file prima di importare.</div>}<div className="catalog-import-preview-head"><h3>Anteprima</h3><span>{showAllImport?imported.products.length:Math.min(5,imported.products.length)} di {imported.products.length} righe</span></div><div className="catalog-import-preview"><table className="catalog-table"><thead><tr><th>Codice</th><th>Descrizione / categoria</th><th>U.m.</th>{importLists.map(k=><th key={k}>Listino {k}</th>)}<th>Operazione</th></tr></thead><tbody>{(showAllImport?imported.products:imported.products.slice(0,5)).map(p=><tr key={p.code}><td className="mono">{p.code}</td><td>{p.name}<small>{p.category||'Senza categoria'}</small></td><td>{p.unit}</td>{importLists.map(k=><td key={k}>{price(p.priceLists?.[k])}</td>)}<td><span className={'catalog-category '+(!existingCodes.has(p.code.toUpperCase())?'catalog-new':'')}>{existingCodes.has(p.code.toUpperCase())?importMode==='skip'?'Mantieni':'Aggiorna':'Nuovo'}</span></td></tr>)}</tbody></table></div>{imported.products.length>5&&<button type="button" className="text-button catalog-show-all" onClick={()=>setShowAllImport(v=>!v)}>{showAllImport?'Mostra prime 5 righe':`Mostra tutti i ${imported.products.length} prodotti`}</button>}</>}
      <footer><button type="button" className="button secondary" onClick={close} disabled={lock}>Chiudi</button><button type="button" className="button primary" disabled={disabled||lock||!canImport} onClick={runImport}><Check size={18}/>{busy?'Importazione…':`Importa${imported?` ${toSave} prodotti`:''}`}</button></footer></>}
    </section></div>}
    {listinoOpen&&mode.importList&&<ListinoImport state={state} busy={busy} disabled={disabled} onAction={onAction} onClose={()=>setListinoOpen(false)}/>}
  </section>;
}
