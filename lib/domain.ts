/** Domain rules for the Prima Colazione pilot. Quantities are always base units. */
import {palletSums,swapInPallets} from './pallet-swap.ts';
// PEDANE (P1, 15/12/2026): base dietro l'interruttore palletCfg.on; spento = gestionale come prima.
import {checkPalletShape,normalizeReads,readDetail,touchRead,type CellPallet,type PalletAction,type PalletCfg,type PalletRead} from './pallets.ts';
// PEDANE (P4, 15/12/2026): Metti al posto (lib/pallets-places.ts).
import {applyPlace,type PlaceAction} from './pallets-places.ts';
// PEDANE (P6, 15/12/2026): carico guidato (lib/pallets-load.ts); pallet.move con applyMove di P5.
import {applyLoad,checkLoad,exitFermo,exitPaperFermo,palletsBackToCell,palletsDispatched,palletsLotFixed,palletsLotMoved,palletsNotLeft,type LoadAction} from './pallets-load.ts';
import {applyConfirm,applyFix,applyMove,applyOffice,applyUndo,palletSnap,palletsStornoTidy,stampGesture,type ConfirmAction,type FixAction,type MoveAction,type OfficeAction,type UndoAction} from './pallets-move.ts';
import {PEDANE} from './pedane-parole.ts';
import {birthBlocked,birthSync} from './pallets-birth.ts';
// PEDANE (P3, 15/12/2026): fogli stampati e blocchetto PEDANA NUOVA (lib/pallets-sheets.ts).
import {applyBlank,applyPrinted,type PrintedAction} from './pallets-sheets.ts';
export type Product = { id:string; code:string; name:string; kind:'finished'|'raw'|'packaging'; unit:string; unitsPerBox:number; minStock:number; category?:string;
 /** @deprecated Campi di prima (LEGACY_PRICE_FIELDS): si leggono come listini 3, 5 e 7 con productPriceLists; nessuna azione li scrive più. */
 priceGelCor?:number|null; priceGelitria?:number|null; priceDistribution?:number|null; inUse?:boolean;
 /**
  * Listino (PR G, 14/12/2026): prezzi per i listini 1-8 di TeamSystem (solo quelli con un prezzo), aliquota IVA, unità di
  * misura di TeamSystem e data «aggiornato al» dell'ultima importazione che li ha toccati. Si cambiano solo importando.
  */
 priceLists?:PriceLists; vatRate?:number|null; tsUnit?:string; pricesAt?:string;
 /** Etichetta: EAN-13/EAN-8, pezzi e peso per cartone, durata in mesi (scadenza = produzione + mesi), testi. */
 ean?:string; piecesPerCarton?:number; pieceWeightG?:number; shelfLifeMonths?:number; labelDescription?:string; ingredients?:string; storage?:string;
 /** Pedana (carichi, D1 di Teo del 10/12/2026): cartoni per strato (1–99) e strati (1–30). Assente = regola di base 9 × 6 = 54; null o '' in ingresso = torna alla base. */
 cartonsPerLayer?:number|null; layersPerPallet?:number|null };
export type ProductInput = Omit<Product,'id'>;
/** Riga di catalog.prices: listini (null toglie, assente = invariato), IVA e unità di misura di TeamSystem (obbligatoria). */
export type CatalogPriceRow={productId:string;lists:PriceLists;vatRate?:number|null;tsUnit:string};
/**
 * Riga del file del listino che non si è potuta importare (correzioni v4.1, punto 7): resta nell'elenco «da sistemare»
 * del catalogo fino alla prossima importazione, che lo sostituisce. row = riga del file; text = perché.
 */
export type PriceToFix={row:number;code:string;name?:string;text:string};
/** Elenco «da sistemare» al massimo (come le righe di catalog.prices); testi corti per il peso dello stato. */
export const PRICE_TO_FIX_MAX=350;
/**
 * Listini (PR G, 14/12/2026, fascicolo «Elenco dei listini»): 8 posti numerati come ORS-LISTINO di TeamSystem. I nomi
 * stanno solo nei dati (carichi.priceListNames), mai nel codice né nei test.
 */
export const PRICE_LISTS=['1','2','3','4','5','6','7','8'] as const;
export type PriceListKey=typeof PRICE_LISTS[number];
/** Prezzo per listino; null in ingresso toglie il prezzo, nello stato restano solo i numeri. */
export type PriceLists=Partial<Record<PriceListKey,number|null>>;
/** Listino dei clienti senza listino (fascicolo 14/12, ore 13:30: il 5 ha quasi tutti i prezzi); si cambia nelle impostazioni. */
export const DEFAULT_PRICE_LIST=5;
/** I tre prezzi del catalogo di prima stanno sui listini 3, 5 e 7 (correzioni v4.1, punto 2). */
export const LEGACY_PRICE_FIELDS:{readonly priceGelCor:'3';readonly priceDistribution:'5';readonly priceGelitria:'7'}={priceGelCor:'3',priceDistribution:'5',priceGelitria:'7'};
const LEGACY_FIELDS=Object.keys(LEGACY_PRICE_FIELDS) as (keyof typeof LEGACY_PRICE_FIELDS)[];
/** Prezzi dell'articolo per listino: i listini nuovi, più i campi di prima dove il listino nuovo non c'è. */
export function productPriceLists(p:Pick<Product,'priceLists'|keyof typeof LEGACY_PRICE_FIELDS>):Partial<Record<PriceListKey,number>>{
 const out:Partial<Record<PriceListKey,number>>={};
 for(const field of LEGACY_FIELDS){const v=p[field];if(typeof v==='number')out[LEGACY_PRICE_FIELDS[field]]=v;}
 for(const key of PRICE_LISTS){const v=p.priceLists?.[key];if(typeof v==='number')out[key]=v;}
 return out;
}
/**
 * Prezzo congelato di un articolo nell'ordine (R9 della v4, formato leggero di R1 delle correzioni v4.1): unitario,
 * listino, sconti di listino a cascata, IVA. La data del listino sta una volta nell'ordine (Order.priceDate); listDate
 * solo quando è diversa (per esempio un prezzo copiato da un altro ordine). source assente = dal listino.
 * check: listino del cliente senza prezzi, usato il predefinito: da controllare.
 */
export type LinePrice={unit:number;list?:number;discounts?:number[];vat?:number;listDate?:string;source?:'manuale'|'riporto';by?:string;at?:string;reason?:string;check?:true};
/** Nome del listino n: quello delle impostazioni, altrimenti «Listino n». */
export function priceListName(state:Pick<State,'carichi'>,n:number):string{return state.carichi?.priceListNames?.[String(n) as PriceListKey]||`Listino ${n}`;}
/** Listino predefinito: quello delle impostazioni, altrimenti 5. */
/**
 * Interruttore del listino (revisione del reparto del 17/12/2026): spento = tutto come main 8e04a3f (niente prezzi congelati,
 * niente prezzi tolti al laboratorio, articoli con i tre prezzi di prima, importazioni del listino rifiutate).
 * Prove: tests/listino-spento.test.ts.
 */
export function tsPricesOn(state:Pick<State,'carichi'>):boolean{return state.carichi?.tsPriceEnabled===true;}
export const TS_PRICES_OFF='Listino di TeamSystem spento: si accende in Impostazioni › Carichi («prezzo del gestionale verso TeamSystem»).';
export function defaultPriceList(state:Pick<State,'carichi'>):number{const n=state.carichi?.defaultPriceList;return typeof n==='number'&&n>=1&&n<=8?n:DEFAULT_PRICE_LIST;}
/**
 * Listino da usare per un cliente dell'anagrafica (fascicolo 14/12, ore 13:30): il suo; senza listino il predefinito; un
 * listino senza nessun prezzo nel catalogo (per esempio il listino 1) dà il predefinito. Ogni prezzo preso dal predefinito
 * ha check = «da controllare» (revisione del reparto del 17/12/2026, difetto 2: anche il cliente senza listino).
 */
export function customerPriceList(state:Pick<State,'carichi'|'products'>,customer:Pick<Customer,'priceList'>|undefined):{list:number;check:boolean}{
 const fallback=defaultPriceList(state);const own=customer?.priceList;
 if(own===undefined)return {list:fallback,check:true};
 const key=String(own) as PriceListKey;
 if(state.products.some(p=>productPriceLists(p)[key]!==undefined))return {list:own,check:false};
 return {list:fallback,check:true};
}
/**
 * Prezzi congelati di un ordine nuovo (R9 della v4): per ogni articolo, il prezzo del listino del cliente in quel momento.
 * Cliente scritto a mano o articolo senza prezzo: niente prezzo, l'ordine si salva con l'avviso (caso 37). La data del
 * listino è la più recente fra quelle degli articoli con il prezzo (formato leggero di R1, correzioni v4.1); un articolo
 * con una data più vecchia la porta sulla sua riga (LinePrice.listDate), così solo quella riga è «da controllare» dopo 30
 * giorni (correzione giro 1, simulazione lunga riga 29: un articolo fuori dal file segnava tutto l'ordine).
 */
function freezeOrderPrices(state:State,customer:Customer|undefined,productIds:string[]):{prices?:Record<string,LinePrice>;priceDate?:string;missing:string[];check:boolean}{
 if(!customer)return {missing:[],check:false};
 const {list,check}=customerPriceList(state,customer);const key=String(list) as PriceListKey;
 const prices:Record<string,LinePrice>={};const missing:string[]=[];let priceDate:string|undefined;const days=new Map<string,string>();
 for(const productId of productIds){
  const p=state.products.find(x=>x.id===productId);if(!p)continue;
  const unit=productPriceLists(p)[key];
  if(unit===undefined){missing.push(p.code);continue;}
  prices[productId]={unit,list,...(typeof p.vatRate==='number'?{vat:p.vatRate}:{}),...(check?{check:true as const}:{})};
  const day=p.pricesAt??state.priceListUpdatedAt;if(day){days.set(productId,day);if(!priceDate||day>priceDate)priceDate=day;}
 }
 for(const [productId,day] of days)if(day!==priceDate)prices[productId]={...prices[productId],listDate:day};
 return {...(Object.keys(prices).length?{prices}:{}),...(priceDate?{priceDate}:{}),missing,check:check&&Object.keys(prices).length>0};
}
/**
 * Reso in quarantena (giro 3, decisione del capo-squadra del 12/12/2026): un record di lotto SEPARATO, in una delle aree
 * che ci sono, con returnRef (il riferimento del reso) e tutto bloccato (blocked = quantity). Nessuna area speciale: così
 * main legge sempre lo stato. Un reso non si fonde mai con un altro record; FEFO, prenotazioni, righe per lotto, lotto
 * preso o partito diverso e i carichi lo saltano; ne esce solo con «Sposta» (reso buono → merce buona) o «Scarto».
 * returnDoc: documento partito a cui il reso si riferisce ('DDT|140|2026'), returnQty: cartoni registrati con il reso;
 * servono a non contare due volte la stessa merce (reso e consegna non riuscita dello stesso DDT).
 */
export type Lot = { id:string; productId:string; code:string; expiry:string; area:string; quantity:number; blocked:number; returnRef?:string; returnDoc?:string; returnQty?:number };
/** Il reso non si rettifica (giro 3): se è buono si sposta sulla merce buona, se no si scarta. */
const RETURN_LOCKED='È un reso in quarantena: se è buono serve «Esito del reso» (amministrazione), se no «Scarto».';
/**
 * Riferimento di un reso che nomina un documento (giro 2, punto 6; giro 3): DDT, D.D.T., bolla, FT, FA, fatt., fattura
 * (anche «Fattura accompagnatoria»), con il numero, anche con «-», «/», «n.», «nr», «n°» in mezzo: «DDT-140»,
 * «ddt nr 5», «FA/12», «Fatt. 12». Gruppi: 1 tipo, 2 separatore, 3 numero, 4 anno dopo «del gg/mm/aaaa».
 * Giro 4: il numero non ha lettere attaccate («DDT 3O2» non è il DDT 3); «fa» e «ft» in minuscolo valgono solo con un
 * separatore («fa/12», «ft. 3», «fa n. 12»): «tre giorni fa 2 CRT» non è una fattura.
 */
const DOC_WORD=String.raw`\b(D\.?D\.?T|bolla|FT|FA|fatt(?:ura)?)(\.?(?:\s+accompagnatoria)?\s*(?:[-/]\s*)?(?:(?:nr|numero|num|n)\.?\s*|n°\s*)?)`;
export const RETURN_DOC_REF=new RegExp(DOC_WORD+String.raw`(\d+(?:\/[A-Za-z0-9]+)?)(?![A-Za-z0-9])(?:\s+del\s+\d{1,2}\/\d{1,2}\/(\d{4}))?`,'i');
/**
 * «fa 2», «ft 3» in minuscolo e senza separatore: parole comuni, non documenti (giro 4, collaudo D3). Ricontrollo del giro 4:
 * subito dopo «reso», «resa», «rientro» o «rif.» sono la fattura («reso fa 152»), se dopo il numero non c'è una quantità
 * («reso fa 2 CRT» resta una frase). Giro 6: fra la parola e «fa» può esserci una virgola, i due punti, il punto e virgola o
 * un trattino («reso, fa 152», «reso: fa 152»). Giro 7: anche il trattino lungo (– e —), il punto e la parentesi aperta
 * («reso – fa 152», «reso. fa 152», «reso (fa 152)»). Giro 8: anche dopo il numero una parola di tempo lascia la frase
 * («reso fa 3 giorni», «reso (fa 10 minuti)», «reso fa 2 ore»), se non segue un altro numero («fa 152 anno 2026»).
 * Giro 9: «ora» non è una parola di tempo (vuol dire anche «adesso»: «reso fa 152 ora in cella» è la fattura 152); «ore» sì.
 * «h» è tempo solo attaccata al numero («2h») o come ultima parola («reso fa 3 h»). Le parole di tempo attaccate al numero
 * («3gg», «2h», «10min», «3giorni») lasciano la frase e non sono un errore di battitura (docRefTypo).
 */
const TIME_WORD=String.raw`(?:giorn[oi]|gg|settiman[ae]|minut[oi]|min|ore|mes[ei]|ann[oi])`;
/** Dopo il numero c'è una parola di tempo? attached: la parola è attaccata al numero («3gg», «2h»). */
const timeAfter=(after:string,attached=false)=>new RegExp(String.raw`^\s*(?:${TIME_WORD}(?![\p{L}])|h(?![\p{L}])${attached?'':String.raw`(?=[\s.,;:!?)\]]*$)`})(?!\.?\s*\d)`,'iu').test(after);
const casualDocWord=(word:string,sep:string,before='',after='',attached=false)=>/^f[at]$/i.test(word)&&word!==word.toUpperCase()&&!/[./\-]|n/i.test(sep)
 &&!(/(?:^|[^\p{L}])(?:res[oaie]|rientr[oaie]|rientrat[oaie]|rif\.?|riferimento)[\s,:;.(\-–—]*$/iu.test(before)&&!/^\s*(?:crt|cartoni|cartone|pedane|pedana|pz|pezzi|colli|kg|casse)(?![\p{L}])/iu.test(after)
  &&!timeAfter(after,attached));
const casualMatch=(m:RegExpMatchArray)=>casualDocWord(m[1],m[2],m.input!.slice(0,m.index),m.input!.slice(m.index!+m[0].length));
/** Giro 9: «fa 3gg», «fa 2h»: numero con una parola di tempo attaccata, letto come numero seguito da quella parola. */
const casualAttached=(m:RegExpMatchArray)=>{
 const t=/^(\d+)(\p{L}+)$/u.exec(m[3]);
 return Boolean(t&&timeAfter(t[2],true)&&casualDocWord(m[1],m[2],m.input!.slice(0,m.index),t[2]+m.input!.slice(m.index!+m[0].length),true));
};
/** Documento nominato in un riferimento: tipo, numero come lo normalizza normalizeDocNumber e anno, se scritto. */
export function refDoc(reference:string):{kind:DocKind;number:string;year?:string}|undefined{
 for(const m of reference.matchAll(new RegExp(RETURN_DOC_REF.source,'gi'))){
  if(casualMatch(m))continue;
  const number=normalizeDocNumber(m[3]);if(!number)continue;
  const year=m[4]??/^\d+\/(\d{4})$/.exec(m[3])?.[1];
  return {kind:/^(d|b)/i.test(m[1])?'DDT':'FA',number,...(year?{year}:{})};
 }
 return undefined;
}
/** Un documento con lettere attaccate alle cifre («DDT 3O2»): il testo da mostrare, altrimenti undefined (giro 4). */
export function docRefTypo(reference:string):string|undefined{
 for(const m of reference.matchAll(new RegExp(DOC_WORD+String.raw`(\d[0-9A-Za-z]*(?:\/[A-Za-z0-9]+)?)`,'gi'))){
  if(casualMatch(m)||casualAttached(m))continue;
  if(!/^\d+(?:\/[A-Za-z0-9]+)?$/.test(m[3]))return m[0].trim();
 }
 return undefined;
}
export type OrderLine = { lotId:string; quantity:number; shipped:number };
/**
 * Uscite parziali (metodo approvato da Teo il 02/12/2026): ogni uscita ha il suo foglio, il suo «pronto» con le
 * quantità, il suo documento e la sua partenza. Il pronto tiene una riga per ogni riga aperta dell'ordine, anche a 0;
 * una riga minore del residuo ha il motivo. Nessun campo è obbligatorio: gli ordini e i documenti di prima restano validi.
 */
export type PreparedReason='mancano'|'mezzo'|'cliente'|'altro'|'correzione'|'dopo';
export const PREPARED_REASONS:readonly PreparedReason[]=['mancano','mezzo','cliente','altro','correzione','dopo'];
export const PREPARED_REASON_NAMES:Record<PreparedReason,string>={mancano:'Mancano in cella',mezzo:'Non sta sul mezzo',cliente:'Il cliente ne vuole meno adesso',altro:'Altro',correzione:'Correzione di una partenza già registrata',dopo:'Arrivata dopo la stampa: parte la prossima volta'};
/** altLot: «il magazziniere ha preso un altro lotto», da registrare con order.swapLot (facoltativo, solo true; collaudo 14/12). */
export type PreparedLine={lotId:string;quantity:number;open:number;reason?:PreparedReason;note?:string;altLot?:true};
/**
 * Conferma del carico (flusso completo, F1, 14/12/2026): ogni pronto salvato da questa versione è la conferma del
 * magazzino riportata nel gestionale. sheet: codice del foglio scritto; after: il foglio aveva righe arrivate dopo la stampa.
 */
export type PreparedConfirm={at:string;sheet?:string;after?:true};
/** Cartone rotto (R7 v4 e correzioni v4.1 punto 4): later = il cliente lo vuole dopo; decide = «da decidere» (laboratorio). */
export type PreparedBroken={lotId:string;quantity:number;later?:boolean;decide?:true;scrapped:boolean};
/** Pronto di un'uscita: n è provvisorio (si decide alla partenza, con il riferimento del documento). */
export type OrderPrepared={n:number;at:string;lines:PreparedLine[];
 /** Pedane contate al pronto (carichi, dal 11/12/2026): resta anche nella copia del pronto del documento. */
 pallets?:number;
 /** Conferma del carico; proposed: le righe del foglio (lotto, residuo) quando la conferma le ha cambiate; broken: cartoni rotti. */
 confirm?:PreparedConfirm;proposed?:{lotId:string;quantity:number}[];broken?:PreparedBroken[];
 /** Pedane confermate a versioni (F4): v1 al pronto, poi order.palletsFix; nello stato la v1 e le ultime 4. */
 loads?:LoadConfirm[];
 /**
  * Revisione del reparto 17/12, difetto 2: quello che «Annulla pronto» rimette per tornare all'ordine di prima della
  * conferma (lotto diverso, cartoni in più, residuo chiuso). Quantità con segno: + si riprende, − si toglie. I cartoni
  * rotti non ci sono: lo scarto è già registrato e non si annulla.
  */
 undo?:{lines:{lotId:string;quantity:number}[];toProduce?:{productId:string;quantity:number}[]}};
/**
 * Pedane confermate (flusso completo, F4, 14/12/2026): com'è davvero il camion, riportato dal foglio firmato.
 * k: 'intera' | 'strati' (a video «resto», come pallet-plan.ts) | 'mista'; r: [lotId, cartoni] per pedana.
 * Ogni versione si aggiunge e non si riscrive; tutte restano intere nel dettaglio dello storico (workspace_audit).
 */
export type LoadPalletKind='intera'|'strati'|'mista';
export const LOAD_PALLET_KINDS:readonly LoadPalletKind[]=['intera','strati','mista'];
export const LOAD_PALLET_KIND_NAMES:Record<LoadPalletKind,string>={intera:'intera',strati:'resto',mista:'mista'};
export type LoadPallet={k:LoadPalletKind;r:[string,number][]};
export type LoadConfirm={v:number;at:string;by?:string;sheet?:string;reason?:string;pallets:LoadPallet[];vehicleId?:string;epalOut?:number;driver?:string;
 /** F4b: versione proposta in automatico da una correzione del lotto (swapInPallets), da controllare sul foglio. */
 auto?:true};
/** Pedane mandate dalla pagina (order.prepare load, order.palletsFix load). Campi assenti nella correzione = quelli della versione prima. */
export type LoadInput={pallets:LoadPallet[];vehicleId?:string|null;epalOut?:number|null;driver?:string|null};
/** Versioni delle pedane: nello stato la v1 e le ultime 4; dalla v6 l'avviso; la v21 della stessa uscita si rifiuta. */
export const LOADS_KEPT=5;
export const LOAD_VERSION_MAX=20;
export const LOADS_WARN_TEXT='Troppe correzioni: controlla il foglio.';
export const LOADS_TOO_MANY_TEXT='Troppe correzioni per questa uscita: parlane con Teo.';
/** F4b (R1 della v3, caso 6): il lotto preso diverso dopo la conferma del carico passa da «Correggi la conferma». */
/** altLot con la conferma del carico (collaudo dell'unione, difetto 3). */
export const ALT_LOT_WITH_CONFIRM_TEXT='Con la conferma del carico il lotto preso davvero si scrive sulla riga con «Lotto diverso», non con «ha preso un altro lotto».';
export const SWAP_CONFIRMED_TEXT='Il carico è già confermato: per cambiare un lotto annulla il pronto e rifai la conferma (Correggi la conferma).';
/**
 * Revisione del reparto 17/12 (difetto 3): il magazziniere ha confermato il foglio quando il pronto ha il codice del foglio
 * oppure la conferma ha cambiato qualcosa rispetto al foglio (righe ridotte, cartone rotto, lotto diverso, cartoni in più, resto
 * chiuso). Un pronto senza codice e uguale al foglio (anche quelli di prima) si corregge ancora con «Lotto preso diverso».
 * Le pedane (loads) non contano mai, proposte o scritte a mano (ricorrezione g2 del 17/12): la pagina le manda sempre, anche
 * con «Tutto come da foglio», e il server non conosce la proposta (la calcola la pagina, proposeLoadPallets). Con le pedane il
 * cambio del lotto le aggiorna in automatico (autoLoad). Prove: tests/revisione-reparto-g2.test.ts.
 */
export function sheetConfirmed(p:Pick<OrderPrepared,'confirm'|'proposed'|'broken'|'undo'|'lines'>|undefined):boolean{return Boolean(p?.confirm&&(p.confirm.sheet||p.proposed||p.broken?.length||p.undo||p.lines.some(l=>l.quantity<l.open)));}
/** Lotto diverso, cartoni in più e cartone rotto nella conferma del carico (order.prepare, F1). */
export type PrepareSwap={fromLotId:string;toLotId:string;quantity:number;reason?:string;note?:string};
export type PrepareExtra={lotId:string;quantity:number;agreed:true;note?:string};
export type PrepareBroken={lotId:string;quantity:number;later?:boolean;decide?:true};
/** «Da chiarire» (F1): il foglio non si legge; niente documento finché il carico non è confermato. row: riga R n del foglio. */
export type OrderUnclear={at:string;note:string;row?:number};
/** Documento dell'ordine. Con quantità è una partenza (uscita n, con la copia del pronto); senza è «Collega documento». */
export type OrderDocument = {reference:string;at:string;quantities:{lotId:string;quantity:number}[];note?:string;n?:number;prepared?:OrderPrepared;
 /** La nota l'ha scritta il server dalle righe ridotte del pronto (regola I5), non l'ufficio. */
 autoNote?:boolean;
 /** Carichi (dal 11/12/2026): documento di TeamSystem, carico della prima registrazione, lotti partiti corretti dopo. */
 doc?:DocInfo;load?:DispatchLoad;swaps?:DocSwap[];
 /** F6: riferimento del passaggio a TeamSystem (order.ts.ref) consumato da questa partenza: ts.issue ripetuto = «già registrato». */
 tsRef?:string;
 /** Consegna non riuscita (giro 1), sulla prima registrazione dell'uscita: la merce è tornata in quarantena. */
 failed?:{at:string;reason:string};
 /**
  * «Merce non partita» (F7), sulla prima registrazione dell'uscita: late = parte più tardi (giorno e posto, nessun
  * movimento); notLeft = non parte più (storno nel lotto, merce bloccata). Una volta ciascuno; late poi notLeft sì.
  */
 late?:{at:string;day:string;where:NotLeftWhere;reason:string};notLeft?:{at:string;reason:string};
 /**
  * Cartoni già rientrati per lotto partito (giro 4), sulla prima registrazione dell'uscita: resi con questo documento e
  * consegna non riuscita. Il conto sta con l'ordine, non con il record del reso (che vuoto va in archivio).
  */
 returned?:{lotId:string;quantity:number}[]};
/** Dove resta la merce che parte più tardi (F7): in cella oppure sul camion. */
export type NotLeftWhere='cella'|'camion';
/** Avviso sulla catena del freddo di «Parte più tardi» (F7): lo stesso testo nello storico e nella finestra (F8b). */
export const notLeftColdText=(where:NotLeftWhere)=>`Merce surgelata ferma ${where==='cella'?'in cella':'sul camion'}: controlla la temperatura (catena del freddo) prima di farla ripartire; se non è sicura usa «Non parte più».`;
/**
 * Ordine. customer è il nome mostrato (per un cliente dell'anagrafica, la ragione sociale al momento dell'ordine).
 * Dal 02/12/2026 (consegna o ritiro, richiesta di Teo): delivery dice chi porta la merce; deliveryAddress è l'indirizzo di
 * consegna con «noi» (scelto fra quelli del cliente, deliveryAddressId, oppure scritto a mano), vuoto con «ritira».
 * customerId collega l'ordine all'anagrafica; senza, il cliente è scritto a mano («cliente non in anagrafica»).
 * date è la data consigliata, facoltativa: con la data, i lotti assegnati scadono quel giorno o dopo.
 * destination resta per gli ordini di prima (testo libero) e, negli ordini nuovi, ripete in breve consegna o ritiro,
 * così chi legge solo destination (versioni precedenti, ripristino di un backup) vede comunque un testo giusto.
 */
export type Order = { id:string; customer:string; destination:string; customerId?:string; customerCode?:string; delivery?:DeliveryMode; deliveryAddress?:string; deliveryAddressId?:string;
 /** Data consigliata (decisione di Teo del 02/12/2026): facoltativa; il giorno vero lo decide il magazziniere. Gli ordini di prima l'hanno tutti. */
 date?:string; status:'reserved'|'prepared'|'partial'|'dispatched'|'cancelled'; lines:OrderLine[]; documentRef?:string; documents:OrderDocument[]; closedAt?:string;
 /** Pronto dell'uscita in corso, solo con status 'prepared' (gli ordini pronti di prima ne sono senza). */
 prepared?:OrderPrepared;
 /** Motivo dell'annullamento (dell'ordine o del residuo). */
 cancelNote?:string;
 /**
  * «Da produrre» (passo 2, decisione di Teo del 02/12/2026, D1): la parte richiesta che non c'era, per articolo e senza
  * lotto. Non è prenotata (fuori da reservationIndex): la merce valida che entra la assegna da sola (D2), il rilascio la
  * rimette qui (D2b). Assente negli ordini di prima e in quelli senza parte mancante.
  */
 toProduce?:OrderToProduce[];
 /** «Da chiarire» (F1): solo su ordini prenotati o parziali; la conferma del carico la toglie. */
 unclear?:OrderUnclear;
 /** Con una parte da produrre (E1, Teo, 03/12/2026): true = il cliente aspetta tutto; false = parte subito quello che c'è. */
 waitAll?:boolean;
 /** Registro dell'ordine (B0): ogni assegnazione (delta > 0) e ogni rilascio (delta < 0) dopo la creazione. */
 log?:OrderLogEntry[];
 /** Documento in TeamSystem per l'uscita n (flusso di Teo dell'11/12/2026): passato (sentAt), emesso (number e date), poi la partenza lo consuma. */
 ts?:OrderTs;
 /** Carichi (dal 11/12/2026): rif. ordine del cliente (OdA) e piano di carico (giorno, mezzo, fermata). */
 /** Pedane scelte nel configuratore (Teo, 11/12/2026): per articolo e senza lotto, i lotti li mette il FEFO quando si stampa. Assente = proposta automatica. createdAt: quando è arrivato l'ordine (calendario). */
 customerRef?:CustomerRef;plan?:OrderPlan;pallets?:OrderPallet[];createdAt?:string;
 /** Listino (PR G, 14/12/2026): prezzo congelato per articolo (productId) e data del listino usato, il più vecchio. */
 prices?:Record<string,LinePrice>;priceDate?:string;
 /**
  * Riporto al prossimo ordine (PR F, F15): carried = riporti entrati in questo ordine, una voce per riporto (l'origine non
  * sta sulle righe, che si uniscono e si dividono); carriedOut = parte da produrre tolta da questo ordine e messa da parte.
  * Solo interni: non vanno mai sul documento.
  */
 carried?:OrderCarried[];carriedOut?:OrderCarriedOut[] };
/**
 * Riporto in attesa (PR F, F15; fatti fissi di Teo del 14/12): parte da produrre tolta dall'ordine di origine e messa da
 * parte per il cliente, finché non entra da sola nel suo prossimo ordine. Non è domanda alla produzione finché aspetta.
 * price: prezzo e sconti di listino dell'ordine di origine, con la data del listino (una nuova importazione non lo cambia).
 * times: quante volte è stato riportato (1 = la prima). note: per esempio «tornato dall'ordine … annullato».
 */
export type Carryover={id:string;customerId:string;productId:string;quantity:number;fromOrderId:string;fromCustomerOrderNo?:string;fromDate:string;times:number;price?:LinePrice;at:string;by?:string;note?:string};
/**
 * Riporto entrato in un ordine: copia della voce del deposito (carryId = id del riporto). at: quando era stato messo da
 * parte (assente negli ordini di prima): se l'ordine si annulla, il riporto torna in attesa con i suoi giorni d'attesa.
 */
export type OrderCarried={carryId:string;fromOrderId:string;fromCustomerOrderNo?:string;fromDate:string;productId:string;quantity:number;times:number;price?:LinePrice;at?:string};
/** Parte tolta dall'ordine e messa da parte (carryId = id del riporto nel deposito). */
export type OrderCarriedOut={carryId:string;productId:string;quantity:number;at:string;by?:string};
/** Riporti in attesa al massimo (rifiuto in order.carry; il ritorno da un ordine annullato non si rifiuta mai). */
export const CARRYOVERS_MAX=500;
/** Parte di un ordine da produrre: articolo e quantità, senza lotto. */
/** code e unit: copia di codice e unità dell'articolo, salvata quando l'ordine si chiude con la parte ancora da produrre (annullamento). */
export type OrderToProduce={productId:string;quantity:number;code?:string;unit?:string};
/** Voce del registro dell'ordine: lotto, quantità assegnata (> 0) o rilasciata (< 0), operazione che l'ha causata. */
export type OrderLogEntry={at:string;lotId:string;delta:number;cause:string;
 /** Articolo e codice del lotto al momento della voce: la scheda li mostra anche dopo che il lotto vuoto va in archivio. */
 productId?:string;lotCode?:string;
 /** Rilascio su un ordine che non ha mai fatto la scelta E1: «scelta del cliente da fare». */
 choicePending?:true;
 /** Voce della conferma del carico di questo ordine o del suo annullamento (revisione 17/12): non rende vecchio il foglio. */
 own?:true};
/** Voci del registro tenute nell'ordine (le più recenti); lo storico le tiene tutte. */
export const ORDER_LOG_MAX=200;
/**
 * Scelta del cliente da fare (revisione del 06/12/2026): un ordine con «da produrre» che non ha mai avuto la scelta E1
 * (pieno alla creazione, ordine di prima, righe con il lotto scritto) e lo riceve con un rilascio. Non stampa «PARTE
 * SOLO QUESTO», non aspetta tutto, e il pronto chiede la stessa conferma di «Aspetta tutto».
 */
export const orderChoicePending=(o:Pick<Order,'waitAll'|'toProduce'|'status'>)=>o.status!=='cancelled'&&o.status!=='dispatched'&&o.waitAll===undefined&&orderToProduceTotal(o)>0;
/** Totale da produrre di un ordine (0 per gli ordini di prima). */
export const orderToProduceTotal=(o:Pick<Order,'toProduce'>)=>(o.toProduce??[]).reduce((t,x)=>t+x.quantity,0);
/** «Da produrre» di un ordine in una riga: «PROVA-13 12 CRT, PROVA-14 3 CRT» (senza unità per il motivo automatico, B2). */
/**
 * Codice e unità da mostrare per una riga «da produrre»: in un ordine chiuso quelli salvati alla chiusura, così un articolo
 * sbloccato e cambiato dopo (A56-1) non cambia l'ordine di allora; senza copia (ordini di prima) o con l'ordine aperto, il catalogo.
 */
export function toProduceShown(order:{status?:Order['status']},x:OrderToProduce,live?:Pick<Product,'code'|'unit'>):{code?:string;unit?:string}{
 if((order.status==='cancelled'||order.status==='dispatched')&&typeof x.code==='string')return {code:x.code,unit:x.unit};
 return {code:live?.code,unit:live?.unit};
}
export function orderToProduceText(products:Pick<Product,'id'|'code'|'unit'>[],o:Pick<Order,'toProduce'>&{status?:Order['status']},withUnit=true):string{
 return (o.toProduce??[]).map(x=>{const s=toProduceShown(o,x,products.find(y=>y.id===x.productId));return `${s.code??'articolo'} ${x.quantity}${withUnit&&s.unit?` ${s.unit}`:''}`;}).join(', ');
}
/**
 * Riga spuntata «ha preso un altro lotto» già cambiata in parte in questo pronto (cambio dal suo lotto registrato dopo il
 * pronto) e riaperta per il resto (collaudo 4, 14/12): solo lì vale «I rimanenti … sono del lotto …: nessun cambio»
 * (order.keepLot). La usano la finestra (pulsante) e il server (collaudo 5). Si ricava dal registro dell'ordine.
 */
export function swapReopened(o:Order|undefined,lotId:string):boolean{
 const p=o?.status==='prepared'?o.prepared:undefined;
 if(!p?.lines.some(l=>l.lotId===lotId&&l.altLot===true&&l.quantity>0))return false;
 return (o!.log??[]).some(e=>e.cause==='order.swapLot'&&e.lotId===lotId&&e.delta<0&&e.at>=p.at);
}
/**
 * Fase «In attesa di produzione» (B11 ed E1): ordine aperto non pronto con «da produrre» e senza righe da preparare,
 * oppure con «Aspetta tutto». Niente voce in «Da fare adesso», niente foglio nella stampa di oggi e domani.
 */
export function orderWaitsProduction(o:Order):boolean{return (o.status==='reserved'||o.status==='partial')&&orderToProduceTotal(o)>0&&(o.waitAll===true||!openOrderLines(o).length);}
/** Operazioni dopo le quali gli ordini in attesa prendono la merce valida libera (D2 e B4). */
const ASSIGN_AFTER:ReadonlySet<string>=new Set(['lot.receive','lot.return','inventory.import','lot.block','lot.adjust','lot.scrap','lot.consume','production.close','production.deviceClose','production.adjust','order.cancel','order.unprepare','order.dispatch','ts.issue']);
/** Nomi delle operazioni nel registro dell'ordine. */
export const ORDER_LOG_CAUSES:Record<string,string>={'production.close':'chiusura lavorazione','production.deviceClose':'chiusura lavorazione dal ponte','production.adjust':'correzione della produzione','lot.receive':'entrata','lot.return':'reso','inventory.import':'inventario','lot.block':'blocco o sblocco','lot.transfer':'trasferimento','lot.returnRelease':'esito del reso','lot.returnOutcome':'esito del reso','lot.adjust':'rettifica','lot.scrap':'scarto','lot.consume':'consumo','order.cancel':'annullamento di un ordine','order.unprepare':'pronto annullato','order.dispatch':'partenza','ts.issue':'partenza al numero del documento','order.waitAll':'scelta aspetta tutto','order.prepare':'conferma del carico'};
/**
 * Codice del foglio (B7): 4 caratteri, senza 0, O, 1, I, da id ordine + uscita + righe aperte con lotto. Cambia quando
 * assegnazione o rilascio cambiano le righe fra la stampa e il pronto («foglio superato: ristampa»).
 */
const SHEET_CODE_ALPHABET='23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export function sheetCodeOf(orderId:string,n:number,open:{lotId:string;quantity:number}[]):string{
 const key=`${orderId}|${n}|${[...open].filter(l=>l.quantity>0).sort((a,b)=>a.lotId.localeCompare(b.lotId)).map(l=>`${l.lotId}:${l.quantity}`).join(',')}`;
 let h=0x811c9dc5;for(let i=0;i<key.length;i++){h^=key.charCodeAt(i);h=Math.imul(h,0x01000193)>>>0;}
 let out='';for(let k=0;k<4;k++){out+=SHEET_CODE_ALPHABET[h%32];h=Math.floor(h/32);}
 return out;
}
/** Codice del foglio attuale di un ordine (righe aperte con lotto, uscita in corso). */
export function orderSheetCode(o:Order):string{return sheetCodeOf(o.id,nextShipmentNumber(o),openOrderLines(o).map(l=>({lotId:l.lotId,quantity:l.quantity-l.shipped})));}
export type SheetCodeCheck={status:'current'}|{status:'after';sheet:{lotId:string;quantity:number}[];after:{at:string;lotId:string;quantity:number}[]}|{status:'reprint'};
/**
 * Codice scritto nel pronto (B7): uguale all'attuale → tutto come da foglio. Diverso → si ripercorre all'indietro il
 * registro dell'ordine fino all'ultima partenza: trovato con solo assegnazioni dopo → righe del foglio e righe arrivate
 * dopo; trovato con un rilascio dopo, oppure non trovato → solo «ristampa».
 */
export function checkSheetCode(o:Order,code:string):SheetCodeCheck{
 const wanted=code.trim().toUpperCase();if(wanted===orderSheetCode(o))return {status:'current'};
 const n=nextShipmentNumber(o);const lastOut=orderShipments(o).map(s=>s.at).sort().at(-1)??'';
 const open=new Map(openOrderLines(o).map(l=>[l.lotId,l.quantity-l.shipped]));
 const entries=(o.log??[]).filter(e=>e.at>lastOut);
 const undone:OrderLogEntry[]=[];
 for(let k=entries.length-1;k>=0;k--){
  const e=entries[k];open.set(e.lotId,(open.get(e.lotId)??0)-e.delta);if(!e.own)undone.unshift(e);
  const sheet=[...open].map(([lotId,quantity])=>({lotId,quantity})).filter(l=>l.quantity>0);
  if(sheetCodeOf(o.id,n,sheet)===wanted){
   // Revisione 17/12 (difetto 2): le voci della conferma di questo ordine e del suo annullamento (own) non sono cambiamenti
   // fatti da altri: «Correggi la conferma» riusa il foglio. Un rilascio vero dopo la stampa chiede sempre la ristampa.
   if(undone.some(x=>x.delta<0))return {status:'reprint'};
   if(!undone.length)return {status:'current'};
   return {status:'after',sheet,after:undone.map(x=>({at:x.at,lotId:x.lotId,quantity:x.delta}))};
  }
 }
 return {status:'reprint'};
}
export const PRODUCTION_LINE='linea-1';
export type DeviceClose = {eventId:string;deviceId:string;counterStart:number;counterEnd:number;counterModulo?:number;deviceClosedAt:string;anomalies:string[]};
/** cartons = cartoni letti; scrapCartons = scarti dichiarati alla chiusura. La quantità buona non viene caricata a magazzino. */
/** Cambio dell'IDENT. durante la lavorazione (decisione di Teo del 28/11/2026). */
export type IdentChange = {at:string;from:string;to:string};
export type Session = { id:string; productId:string; productCode:string; productName:string; unitsPerBox:number; unit?:string; line?:string; day:string; operator:string; lotCode:string; expiry:string; status:'active'|'closed'; cartons:number; startedAt:string; closedAt?:string; source:'manual'|'device'; stockLoaded:boolean; autoLoad?:boolean; loadedLotId?:string; loadedQuantity?:number; piecesPerCarton?:number; pieceWeightG?:number; ident?:string; identChanges?:IdentChange[]; label?:SessionLabel; continuedFrom?:{day:string;sessionId:string}; manualLot?:{proposed:string}; corrections?:SessionCorrection[]; scrapCartons?:number; closeNote?:string; closedBy?:'manual'|'device'|'manual-override'; device?:DeviceClose };
/** Rettifica dei cartoni di una lavorazione (solo amministrazione): causale e responsabile obbligatori. */
export type SessionCorrection = {id:string;at:string;delta:number;before:number;after:number;reason:string;responsible:string;actor?:string;stockDelta:number};
/** Variazione esplicita del fisico di un lotto, registrata nell'evento che la causa. */
/** day (F6): data del documento (AAAA-MM-GG) dello scarico al numero, solo se diversa dal giorno dell'evento. */
export type Move = {lotId:string;delta:number;kind:'receive'|'return'|'dispatch'|'transfer'|'adjust'|'scrap'|'consume'|'produce'|'production-adjust';day?:string};
export type Audit = {id:string;at:string;action:string;detail:string;actor?:string;moves?:Move[]};
/** Impostazioni di produzione ed etichetta. autoLoad: carico automatico alla chiusura (predefinito sì). */
export type Settings = {productionArea?:string;autoLoad?:boolean;labelProducer?:string;labelPrint?:'automatica'};
/**
 * Etichette Zebra (decisioni di Teo del 28/11/2026, docs/ETICHETTE-ZEBRA.md). Il catalogo contiene solo riferimenti
 * ai modelli che stanno sul PC del reparto (nomi, impronte, stato), mai il testo ZPL. La stampa automatica è spenta
 * se Settings.labelPrint non vale espressamente 'automatica'.
 */
export const LABEL_STATUSES=['ok','avviso','bloccata','manca'] as const;
export type LabelStatus=typeof LABEL_STATUSES[number];
/** Stati con cui l'etichetta si può stampare in automatico; bloccata e manca: si stampa da ZebraDesigner. */
export const LABEL_PRINTABLE:readonly LabelStatus[]=['ok','avviso'];
export type LabelTemplate={id:string;folder:string;name:string;title?:string;codes:string[];status:LabelStatus;zplFile?:string;zplSha256?:string;nlblSha256?:string;expiryMonths?:number;warnings?:string[]};
export const LABEL_CATALOG_MAX=400;
/** Un invio all'etichettatrice: all'avvio o a ogni cambio di IDENT.; il ponte non lo stampa dopo notAfter. */
export type LabelJob={id:string;kind:'avvio'|'ident';at:string;notAfter:string;ident:string};
export const LABEL_JOB_TTL_MS=10*60_000;
export const LABEL_JOBS_KEPT=20;
/** Etichetta fissata nella lavorazione all'avvio: non cambia se il catalogo cambia dopo. */
export type SessionLabel={templateId:string;folder:string;name:string;status:LabelStatus;zplFile?:string;zplSha256?:string;lotText:string;expiryText:string;ident:string;auto:boolean;jobs:LabelJob[];jobSeq?:number;fileMismatch?:true};
/**
 * Inventario iniziale da Excel (richiesta del PC reparto con l'ok di Teo, 01/12/2026): una riga del file
 * come la legge lib/inventory-io.ts. Scadenza AAAA-MM-GG se il file aveva una data valida, altrimenti il testo scritto; quantità
 * come numero se il file aveva un numero, altrimenti il testo: i controlli sono tutti in planInventoryImport.
 */
export type InventoryField='code'|'lot'|'expiry'|'quantity'|'area'|'note';
/** issues: problemi di una cella trovati leggendo il file (data, collegamento, errore, formula senza valore): errori della riga. */
export type InventoryRowInput={row:number;code:string;lot:string;expiry:string;quantity:number|string;area?:string;note?:string;loadExisting?:boolean;issues?:{field:InventoryField;text:string}[]};
/** Un caricamento di inventario già fatto: l'impronta del contenuto impedisce di caricare due volte lo stesso file. */
export type InventoryImport={id:string;at:string;file:string;fingerprint:string;rows:number;skipped?:number;skippedPresent?:number;skippedCovered?:number;skippedExpired?:number;responsible:string;actor?:string;
};
/**
 * Anagrafica clienti (richiesta di Teo dal PC reparto, 02/12/2026). Il codice è quello di TeamSystem, il numero prima
 * della barra nel report «Progressivi IVA clienti per elenchi»: unico, è la chiave. Il numero dopo la barra si conserva
 * soltanto. Gli indirizzi di consegna non coincidono con la sede legale. Nessun dato vero dei clienti nel codice o nei test.
 */
export type DeliveryMode='noi'|'ritira';
export const DELIVERY_NAMES:Record<DeliveryMode,string>={noi:'La consegniamo noi',ritira:'Ritira il cliente (a suo carico)'};
export type DeliveryAddress={id:string;label?:string;address:string};
/** Lunghezza massima dell'indirizzo di consegna di un ordine. */
export const ORDER_ADDRESS_MAX=300;
/** Consegna o ritiro di un ordine in una riga: ordini nuovi con delivery, quelli di prima con il testo scritto allora. */
export function orderDeliveryText(o:{delivery?:DeliveryMode;deliveryAddress?:string;destination?:string}):string{
 if(o.delivery==='ritira')return DELIVERY_NAMES.ritira;
 if(o.delivery==='noi')return `${DELIVERY_NAMES.noi}${o.deliveryAddress?`: ${o.deliveryAddress}`:''}`;
 return o.destination?`Destinazione (scritta a mano): ${o.destination}`:'Consegna o ritiro non indicato';
}
/** Data consigliata di un ordine (facoltativa, Teo 02/12/2026): «Data consigliata gg/mm/aaaa» oppure «Senza data». */
export function orderDateText(o:{date?:string}):string{return o.date?`Data consigliata ${o.date.split('-').reverse().join('/')}`:'Senza data';}
/** Righe ancora da partire di un ordine (richiesto − partito > 0). */
export const openOrderLines=(o:Order)=>o.lines.filter(l=>l.quantity>l.shipped);
/** Partenza dell'ordine (un documento con quantità) con il suo numero di uscita. */
export type OrderShipment={n:number;reference:string;at:string;quantities:{lotId:string;quantity:number}[];note?:string;autoNote?:boolean;prepared?:OrderPrepared;correction:boolean};
/**
 * Partenze dell'ordine, numerate: l'uscita n è 1 + i riferimenti diversi già registrati con quantità. Lo stesso
 * riferimento è la stessa uscita (correzione). I documenti senza quantità («Collega documento») non contano; i
 * documenti di prima senza n si numerano nel loro ordine con la stessa regola.
 */
export function orderShipments(o:Pick<Order,'documents'>):OrderShipment[]{
 const byRef=new Map<string,number>();const out:OrderShipment[]=[];
 for(const d of o.documents){
  if(!d.quantities?.length)continue;
  const seen=byRef.get(d.reference);const n=seen??d.n??byRef.size+1;if(seen===undefined)byRef.set(d.reference,n);
  out.push({n,reference:d.reference,at:d.at,quantities:d.quantities,...(d.note?{note:d.note}:{}),...(d.autoNote?{autoNote:true}:{}),...(d.prepared?{prepared:d.prepared}:{}),correction:seen!==undefined});
 }
 return out;
}
/**
 * Righe del pronto dell'ultima uscita partita (la n più alta), per i motivi che valgono per il residuo («senti il
 * cliente», «all'uscita n mancavano»). Una correzione con lo stesso riferimento è la stessa uscita: per ogni lotto
 * conta la riga più recente di quell'uscita che non sia «correzione», così il motivo vero non si perde.
 */
export function lastExitPrepared(o:Pick<Order,'documents'>):{n:number;lines:PreparedLine[]}|undefined{
 const shipments=orderShipments(o).filter(sh=>sh.prepared);if(!shipments.length)return undefined;
 const n=Math.max(...shipments.map(sh=>sh.n));const byLot=new Map<string,PreparedLine>();
 for(const sh of shipments.filter(x=>x.n===n))for(const l of sh.prepared!.lines)if(l.reason!=='correzione')byLot.set(l.lotId,l);
 return {n,lines:[...byLot.values()]};
}
/** Numero della prossima uscita: 1 + i riferimenti diversi delle partenze già registrate. */
export function nextShipmentNumber(o:Pick<Order,'documents'>):number{return new Set(orderShipments(o).map(s=>s.reference)).size+1;}
/** Righe del pronto con meno del residuo e il motivo «mancano»: quanti mancavano in cella. */
export const preparedMissing=(p:OrderPrepared)=>p.lines.filter(l=>l.quantity<l.open&&l.reason==='mancano').map(l=>({lotId:l.lotId,quantity:l.open-l.quantity}));
/** Righe del pronto con meno del foglio e motivo «mezzo», «cliente» o «altro»: cartoni da togliere dalla pedana. */
export const preparedOffPallet=(p:{lines:Pick<PreparedLine,'quantity'|'open'|'reason'|'lotId'>[]})=>p.lines.filter(l=>l.quantity<l.open&&(l.reason==='mezzo'||l.reason==='cliente'||l.reason==='altro')).map(l=>({lotId:l.lotId,quantity:l.open-l.quantity}));
/** Motivo di una riga ridotta, come si scrive: «il cliente ne vuole meno adesso», oppure il testo di «Altro». */
export function preparedReasonText(l:Pick<PreparedLine,'reason'|'note'>):string{if(!l.reason)return '';if(l.reason==='altro')return l.note||'altro';const t=PREPARED_REASON_NAMES[l.reason];return t.charAt(0).toLowerCase()+t.slice(1);}
/** Testo di ricerca di un ordine: cliente, codice cliente, consegna o ritiro, indirizzo, destinazione di prima. */
export function orderSearchText(o:{customer:string;customerCode?:string;delivery?:DeliveryMode;deliveryAddress?:string;destination?:string;date?:string}):string{
 // Solo le parti che ci sono; la data come «gg/mm/aaaa» o «senza data», così cercando «data» non escono tutti gli ordini.
 return [o.customer,o.deliveryAddress,o.customerCode,o.delivery?DELIVERY_NAMES[o.delivery]:'',o.destination!==o.deliveryAddress?o.destination:'',o.date?o.date.split('-').reverse().join('/'):'senza data'].filter(Boolean).join(' ');
}
export type Customer={id:string;code:string;secondaryCode?:string;name:string;vatNumber?:string;taxCode?:string;legalAddress?:string;legalCap?:string;legalCity?:string;legalProvince?:string;
 /** Modo di consegna abituale, facoltativo: nel nuovo ordine è solo un suggerimento («Di solito: …»), la scelta si fa ogni volta. Assente = non indicato. */
 delivery?:DeliveryMode;addresses:DeliveryAddress[];note?:string;active:boolean;
 /** Carichi (dal 11/12/2026): telefono ed email per il richiamo, GDO, vita residua minima in % (solo avviso), orario di consegna. */
 phone?:string;email?:string;gdo?:true;minResidualPercent?:number;deliveryWindow?:string;
 /** Listino del cliente (PR G, 14/12/2026), da 1 a 8; assente = listino predefinito delle impostazioni. */
 priceList?:number;
 /**
  * Sconti % del cliente in TeamSystem (PR G, pezzo G2): fino a 3, a cascata, copiati dall'importazione solo per mostrarli.
  * TeamSystem resta il padrone: il gestionale non li applica agli importi.
  */
 discounts?:number[]};
/** Dati di un cliente come li manda la scheda: tutti i campi (vuoto = cancellato), indirizzi con il loro id se già salvati. */
export type CustomerInput={code:string;secondaryCode?:string;name:string;vatNumber?:string;taxCode?:string;legalAddress?:string;legalCap?:string;legalCity?:string;legalProvince?:string;delivery?:DeliveryMode|'';addresses?:{id?:string;label?:string;address:string}[];note?:string;
 phone?:string;email?:string;gdo?:boolean;minResidualPercent?:number|null;deliveryWindow?:string;
 /** null o '' toglie il listino; assente: customer.update tiene quello salvato (pagina di prima del listino). */
 priceList?:number|null;
 /** Sconti % di TeamSystem: null o [] li toglie; assente: customer.update tiene quelli salvati (la scheda non li manda). */
 discounts?:number[]|null};
/** Riga di customer.prices: null toglie, assente lascia com'è. */
export type CustomerPriceRow={customerId:string;priceList?:number|null;discounts?:number[]|null};
/** Al massimo 3 sconti % per cliente, come le tre caselle «% sconto» di TeamSystem. */
export const CUSTOMER_DISCOUNTS_MAX=3;
export type CustomerField='code'|'secondaryCode'|'name'|'vatNumber'|'taxCode'|'legalAddress'|'legalCap'|'legalCity'|'legalProvince'|'delivery'|'addresses'|'note'|'phone'|'email'|'gdo'|'minResidualPercent'|'deliveryWindow'|'priceList'|'discounts';
/** Una riga del file dei clienti come la legge lib/customer-io.ts: testi così come scritti, i controlli sono in planCustomerImport. */
export type CustomerRowInput={row:number;code:string;secondaryCode?:string;name?:string;vatNumber?:string;taxCode?:string;legalAddress?:string;legalCap?:string;legalCity?:string;legalProvince?:string;delivery?:string;addresses?:string;note?:string;phone?:string;email?:string;gdo?:string;minResidualPercent?:string;deliveryWindow?:string;priceList?:string;issues?:{field:CustomerField;text:string}[]};
/** Limiti pensati per lo stato operativo di 2 MB (i clienti non si archiviano mai). */
export const CUSTOMERS_MAX=300;
export const CUSTOMER_ADDRESSES_MAX=5;
export const CUSTOMER_IMPORT_MAX_ROWS=300;
/**
 * Carichi: dall'ordine alla bolla (decisioni di Teo del 10/12/2026, docs/CARICHI.md). Tutto facoltativo: campo assente =
 * valore di base, così stati, archivi e backup di prima restano validi.
 */
export const DEFAULT_CARTONS_PER_LAYER=9;
export const DEFAULT_LAYERS_PER_PALLET=6;
export type DocKind='DDT'|'FA';
export const DOC_KIND_NAMES:Record<DocKind,string>={DDT:'DDT',FA:'Fattura accompagnatoria'};
/** Rif. ordine del cliente (OdA). */
export type CustomerRef={number:string;date?:string};
/** Piano di carico dell'ordine: giorno, mezzo, fermata nel giro di consegna, documento già numerato da TeamSystem. */
export type OrderPlan={day:string;vehicleId?:string;stop?:number;doc?:{kind:DocKind;number:string;date:string};at:string};
export type OrderPallet={items:{productId:string;cartons:number}[]};
/** via 'ordseq': passato con il file ORDSEQ (pezzo F12); assente = file BOLSEQ o copiato a mano. */
export type OrderTs={n:number;ref:string;kind:DocKind;orders?:string[];sentAt?:string;number?:string;date?:string;issuedAt?:string;source?:'xml'|'mano';sig?:string;via?:'ordseq';
 /** Uscite degli altri ordini già partite con questo documento («idOrdine|n», collaudo 8, giro 2): per ts.issue sono lo stesso documento. */
 departed?:string[]};
/** Documento della partenza: number assente = «da numerare»; shared = stesso documento di un altro ordine. */
export type DocInfo={kind:DocKind;number?:string;date:string;shared?:true};
/** Carico della partenza, solo sulla prima registrazione del documento: una copia, non cambia con l'anagrafica. */
/** tempC, tempC2, tempBoxC, clean, receipt, fridgeSeen, qaName e nc: non più scritti né chiesti dal 11/12/2026 (Teo: niente temperatura da inserire). Restano facoltativi per compatibilità e si leggono soltanto. */
export type DispatchLoad={pallets:number;epalOut:number;epalIn:number;time?:string;vehicleId?:string;vehicleName?:string;plate?:string;atpClass?:string;atpExpiry?:string;driver?:string;tempC?:number;tempC2?:number;tempBoxC?:number;clean?:true;receipt?:true;fridgeSeen?:true;qaName?:string;nc?:true;day?:string;stop?:number};
export type DispatchLoadInput={pallets:number;epalOut:number;epalIn?:number;time?:string;vehicleId?:string;plate?:string;driver?:string;tempC?:number;tempC2?:number;tempBoxC?:number;clean?:boolean;receipt?:boolean;fridgeSeen?:boolean;qaName?:string;nc?:boolean};
/** Lotto partito diverso, corretto dopo la partenza (solo amministrazione). */
export type DocSwap={at:string;fromLotId:string;toLotId:string;quantity:number;reason:string;responsible:string};
/** Mezzo proprio (D10): si disattiva, non si cancella. Targa maiuscola senza spazi; atpExpiry AAAA-MM. */
// CAMION (P10a, 15/12/2026): across = pedane affiancate (2 o 3; vuoto = 2, come prima), lift = sponda idraulica. Facoltativi.
export type Vehicle={id:string;name:string;plate:string;slots:number;atpClass?:string;atpNumber?:string;atpExpiry?:string;note?:string;across?:2|3;lift?:true;active:boolean};
export type VehicleInput={name:string;plate:string;slots:number;atpClass?:string|null;atpNumber?:string|null;atpExpiry?:string|null;note?:string|null;across?:number|null;lift?:boolean|null};
/** Saldo EPAL a rendere (D9): > 0 = il cliente ha EPAL nostre. started assente = «saldo da avviare». */
export type EpalBalance={balance:number;firstAt:string;lastAt:string;started?:true};
/** Uscita registrata senza numero del documento: la numera l'amministrazione. */
/** Non si scrive più dal 11/12/2026: la partenza vuole sempre il documento emesso in TeamSystem. */
export type DocPending={orderId:string;n:number;at:string;customer:string;kind:DocKind};
/**
 * «Da correggere in TeamSystem» (collaudo giro 1, punto 3): promemoria che restano finché l'amministrazione non li chiude
 * con ts.fixDone (motivo obbligatorio). Nascono da annullamento o spostamento con il documento emesso, partenza diversa
 * dal pronto (anche una correzione dell'uscita), reso con un riferimento a un documento, consegna non riuscita.
 */
export type TsFixKind='annullato'|'spostato'|'partito-diverso'|'reso'|'non-riuscita';
/** doc: documento della voce ('DDT|140|2026', giro 4): resi e consegna non riuscita dello stesso documento fanno una voce sola. */
/**
 * Fatto fisso di una voce «annullato» (collaudo 8, giro 3, decisione del capo-squadra): il documento (tipo, numero, data)
 * era stato emesso in TeamSystem per gli ordini `orders` del documento `doc` (cliente e indirizzo, tsDocKey senza rif.) ed è
 * stato tolto dal gestionale con «Annulla pronto», «Annulla il passaggio» o «Annulla tutto» (`how`, l'ultima azione). Il
 * testo della voce non si scrive a mano: lo calcola annulledText dallo stato di adesso, dopo ogni azione. `held`: ordini
 * con un'uscita su quel numero al calcolo di prima (se uno esce dallo stato, archiviato, il testo resta com'era).
 * Facoltativo: le voci scritte prima non l'hanno e restano com'erano.
 * `notOurs` (revisione del reparto sulla testa a43d4ec, F2): l'amministrazione ha corretto il numero di un ordine della voce
 * spuntando «Il numero di prima non è di questo ordine» proprio su questo numero (ts.issue o order.docFix con
 * wrongPrevious). Se nessuno tiene il numero la voce non dice di annullarlo ma di controllare di chi è; il segno cade
 * quando il numero torna a un ordine della voce (tests/scheda-reparto-f2.test.ts).
 */
export type TsAnnulled={kind:DocKind;number:string;date:string;doc:string;orders:string[];how:'pronto'|'passaggio'|'tutto';held?:string[];notOurs?:true};
export type TsFix={id:string;at:string;kind:TsFixKind;text:string;customer?:string;orderId?:string;doc?:string;ann?:TsAnnulled};
/** Ordini al massimo nel fatto di una voce «annullato»: restano gli ultimi (collaudo 9, giro 1). */
export const ANNULLED_ORDERS_MAX=50;
export const TS_FIXES_MAX=300;
/** Da qui «Da fare adesso» avvisa che la lista si sta riempiendo (giro 2, punto 6). */
export const TS_FIXES_WARN=200;
/** Impostazioni dei carichi (fuori da Settings, che è della produzione). Interruttori spenti di base. */
/** requireColdChecks e requireDocNumber non sono usati dal 11/12/2026: nessuna schermata li mostra. */
export type CarichiSettings={hotOrderDays?:number;requireColdChecks?:true;requireDocNumber?:true;epalValueCents?:number;fullTraceSince?:string;bolseqEnabled?:true;tsCustomerCode?:true;transportReason?:string;footNotes?:string;pickupKind?:DocKind;
 /**
  * Listino (PR G, 14/12/2026): prezzo verso TeamSystem (spento fino al Test), nomi dei listini 1-8 (dati, mai nel codice),
  * listino dei clienti senza listino (assente = 5), colonne del file del listino ricordate per la prossima importazione.
  */
 tsPriceEnabled?:true;priceListNames?:Partial<Record<PriceListKey,string>>;defaultPriceList?:number;priceImportMap?:Record<string,string>;
 /**
  * Quando è stato acceso «Prezzo a TeamSystem» (ISO, revisione del reparto 17/12/2026): l'avviso «prezzo mancante» vale
  * solo per gli ordini creati da qui in poi (prova tests/prezzo-mancante-interruttore.test.ts). Si toglie spegnendo.
  */
 tsPriceSince?:string;
 /** Riporto al prossimo ordine (PR F): spento finché le prove finali non sono positive. */
 carryEnabled?:true;
 /** File ORDSEQ per TeamSystem (ordini, pezzo F12): spento finché il Test in TeamSystem con Teo non è riuscito. */
 ordseqEnabled?:true;
 /** F6: true = scarico automatico al numero del documento acceso. Assente = spento (si pubblica spento: revisione del
  * reparto #78, difetto 6): la partenza si registra a mano e tutto va come su main 8e04a3f. */
 autoUnload?:true};
/** Scarico automatico al numero del documento acceso in Configurazione (F6). Spento di base. */
export const autoUnloadOn=(state:Pick<State,'carichi'>):boolean=>state.carichi?.autoUnload===true;
/** Solo le chiavi presenti cambiano; null o '' toglie, false spegne. */
export type CarichiSettingsInput={hotOrderDays?:number|null;requireColdChecks?:boolean|null;requireDocNumber?:boolean|null;epalValueCents?:number|null;fullTraceSince?:string|null;bolseqEnabled?:boolean|null;tsCustomerCode?:boolean|null;transportReason?:string|null;footNotes?:string|null;pickupKind?:DocKind|''|null;
 tsPriceEnabled?:boolean|null;priceListNames?:Partial<Record<PriceListKey,string>>|null;defaultPriceList?:number|null;priceImportMap?:Record<string,string>|null;carryEnabled?:boolean|null;ordseqEnabled?:boolean|null;autoUnload?:boolean|null};
export const VEHICLES_MAX=20;
export const ORDER_PALLETS_MAX=99;
export const PALLET_ITEMS_MAX=30;
export const DOCS_PENDING_MAX=200;
/** Voci di docWhere al massimo: oltre, esce la più vecchia (per quel numero il rifiuto torna quello degli ordini archiviati). */
export const DOC_WHERE_MAX=300;
/** Saldi EPAL al massimo (rifiuto nelle azioni EPAL, mai nella partenza né in validateState). */
export const EPAL_BALANCES_MAX=400;
/** Soglie del freddo in °C: soglie da confermare con il responsabile qualità. */
/** Non usate dal 11/12/2026: nessuna regola blocca per la temperatura. */
export const COLD_OK_MAX=-18;
export const COLD_STOP_ABOVE=-15;
/** Giorni in cui gli ordini chiusi restano nello stato operativo (valvola manuale). */
export const HOT_ORDER_DAYS_MIN=7;
export const HOT_ORDER_DAYS_MAX=30;
/** Giorni di base degli ordini chiusi a portata di mano: 14 (collaudo giro 1, stato più leggero; prima 30). */
export const HOT_ORDER_DAYS_DEFAULT=14;
export type State = {products:Product[];lots:Lot[];orders:Order[];sessions:Session[];audit:Audit[];areas?:string[];settings?:Settings;labels?:LabelTemplate[];inventoryImports?:InventoryImport[];customers?:Customer[];
 /** Vero se l'elenco inventoryCovered ha perso le voci più vecchie (limite INVENTORY_COVERED_MAX). */
 inventoryCoveredTrimmed?:true;
 /** Articolo e lotto (productId|lotto) di ogni riga valida di un inventario già caricato, anche non caricata: avviso nei caricamenti dopo. */
 inventoryCovered?:string[];
 /** Carichi (dal 11/12/2026): mezzi, saldi EPAL per cliente, numeri dei documenti per serie e anno, uscite da numerare, impostazioni. */
 vehicles?:Vehicle[];epal?:Record<string,EpalBalance>;docIndex?:Record<string,string[]>;docsPending?:DocPending[];carichi?:CarichiSettings;
 /**
  * Dove era un numero rimasto solo fra i numeri usati (revisione del reparto, 14/12/2026, S1): 'D|2026|128' → «era
  * sull’uscita 1 di …, corretta … in «DDT 127 …»». Lo scrivono order.docFix e ts.issue quando sostituiscono un numero senza
  * «Il numero di prima non è di questo ordine»; serve al messaggio di rifiuto e alla conferma «usalo qui». Facoltativo.
  */
 docWhere?:Record<string,string>;
 /** Promemoria per l'amministrazione che restano (giro 1): si chiudono solo con ts.fixDone. */
 tsFixes?:TsFix[];
 /**
  * Stampe dei carichi (giro 4, punto 9): piani dei mezzi ('giorno|mezzo' → codice) e schede degli ordini (uscita, partenze,
  * codice delle righe, mezzo e fermata) mandati in stampa, per tutti i browser. Solo promemoria: niente cambia nel fisico.
  */
 loadPrints?:LoadPrints;
 /** Listino (PR G, correzioni v4.1 punto 7): righe dell'ultima importazione rimaste fuori («da sistemare»), con la data. */
 priceListToFix?:{at:string;rows:PriceToFix[]};
 /** Listino (PR G): data «aggiornato al» dell'ultima importazione dei prezzi (catalog.prices). */
 priceListUpdatedAt?:string;
 /** Riporti in attesa per cliente (PR F, F15): assente = nessuno. */
 carryovers?:Carryover[];
 // PEDANE (P1, 15/12/2026): pedane con codice e interruttore. Assenti = interruttore mai acceso, gestionale come prima.
 pallets?:CellPallet[];palletCfg?:PalletCfg};
export type PrintedSheet={at:string;n:number;docs:number;code:string;plan:string};
export type LoadPrints={plans:Record<string,{code:string;at:string}>;sheets:Record<string,PrintedSheet>};
/** Promemoria delle stampe nello stato: al massimo 100 piani e 300 schede, i più recenti. */
export const LOAD_PRINTS_MAX={plans:100,sheets:300} as const;
/** Mezzo e fermata del piano di un ordine, scritti nel promemoria della scheda (giro 4, punto 9): 'mezzo:fermata' o '-'. */
export function planMark(o:Pick<Order,'plan'>):string{return o.plan?.vehicleId?`${o.plan.vehicleId}:${o.plan.stop??''}`:'-';}
export type Action =
 // PEDANE (P1): azioni delle pedane (lib/pallets.ts); senza interruttore acceso il server le rifiuta tutte tranne pallet.config.
 | PalletAction
 | {type:'product.add';product:Omit<Product,'id'>}
 | {type:'product.update';productId:string;product:Omit<Product,'id'>}
 | {type:'product.import';products:Omit<Product,'id'>[];mode:'skip'|'update'}
 /** Listino (PR G): prezzi importati dopo l'anteprima; nome, codice e pezzi per cartone non si cambiano da qui. */
 | {type:'catalog.prices';updatedAt:string;rows:CatalogPriceRow[];create?:ProductInput[];toFix?:PriceToFix[]}
 /** Prezzo di un articolo dell'ordine cambiato a mano, con motivo (solo amministrazione). */
 | {type:'order.price';orderId:string;productId:string;unit:number;reason:string}
 | {type:'lot.receive';lot:Omit<Lot,'id'|'blocked'>}
 | {type:'lot.block';lotId:string;blocked:number;unprepare?:string[]}
 | {type:'lot.transfer';lotId:string;quantity:number;area:string;
  /** Giro 4: su un reso è «Metti da parte» (cambia area, resta in quarantena). Senza, un reso non si sposta. */
  keepReturn?:boolean;
  /** Non più usati per i resi (giro 4: il rilascio è lot.returnRelease): accettati e ignorati. */
  reason?:string;responsible?:string}
 /** Esito del reso «torna merce buona» (giro 4): solo l'amministrazione (lib/permissions.ts). */
 | {type:'lot.returnRelease';lotId:string;quantity:number;area:string;reason:string;responsible:string}
 /** Esito di tutti i resi in quarantena dello stesso documento (giro 4): una scelta per tutte le righe. */
 | {type:'lot.returnOutcome';returnDoc:string;outcome:'release'|'scrap';area?:string;reason:string;responsible:string}
 | {type:'lot.adjust';lotId:string;delta:number;reason:string;responsible:string}
 | {type:'lot.scrap';lotId:string;quantity:number;fromBlocked:boolean;reason:string;responsible:string;
  /** Scarto del cartone rotto di una conferma (F1): solo merce libera; later risponde al «da decidere». */
  brokenOf?:{orderId:string;n:number;later?:boolean}}
 | {type:'lot.consume';lotId:string;quantity:number;reason:string;responsible:string}
 | {type:'lot.return';lot:Omit<Lot,'id'|'blocked'>;reason:string;reference:string}
 | {type:'inventory.import';file:string;rows:InventoryRowInput[];responsible:string;counted:boolean}
 | {type:'customer.add';customer:CustomerInput}
 | {type:'customer.update';customerId:string;customer:CustomerInput}
 | {type:'customer.active';customerId:string;active:boolean}
 | {type:'customer.import';file:string;rows:CustomerRowInput[]}
 /** Listino (PR G, pezzo G2): listino e sconti % dei clienti già in anagrafica, dal file di TeamSystem; assente = invariato. */
 | {type:'customer.prices';file:string;rows:CustomerPriceRow[]}
 | {type:'order.create';order:{customer?:string;customerId?:string;delivery?:DeliveryMode;deliveryAddress?:string;deliveryAddressId?:string;destination?:string;date?:string;waitAll?:boolean;customerRef?:{number:string;date?:string};lines:({lotId:string;quantity:number}|{productId:string;quantity:number})[];pallets?:{items:{productId?:string;code?:string;cartons:number}[]}[];
  /** Riporti (PR F): carryRest = «Parte subito e riporta il resto»; carry = cosa fare di TUTTI i riporti in attesa del cliente. */
  carryRest?:boolean;carry?:{take:string[];keep:string[];cancel:{id:string;reason:string}[]}}}
 /** Riporto al prossimo ordine (PR F): parte da produrre messa da parte per il cliente (solo amministrazione). */
 | {type:'order.carry';orderId:string;productId:string;quantity:number}
 /** Riporto in attesa annullato, con motivo (solo amministrazione). */
 | {type:'carryover.cancel';carryoverId:string;reason:string}
 | {type:'order.prepare';orderId:string;lines?:{lotId:string;quantity:number;reason?:PreparedReason;note?:string;altLot?:boolean}[];confirmPartial?:boolean;pallets?:number;
  /** Conferma del carico (F1): lotto diverso, ordini che perdono merce accettati, cartoni in più, resto chiuso, foglio, cartoni rotti. */
  swaps?:PrepareSwap[];accept?:string[];extra?:PrepareExtra[];closeRest?:boolean;sheet?:string;broken?:PrepareBroken[];
  /** Pedane confermate e mezzo (F4): versione 1. */
  load?:LoadInput}
 /** Correzione delle pedane (F4), solo amministrazione: n assente = il pronto in corso, altrimenti l'uscita partita n. */
 | {type:'order.palletsFix';orderId:string;n?:number;load:LoadInput;reason:string}
 | {type:'order.unclear';orderId:string;note:string;row?:number}
 | {type:'order.waitAll';orderId:string;waitAll:boolean}
 | {type:'order.unprepare';orderId:string;reason:string}
 | {type:'order.cancel';orderId:string;reason?:string}
 | {type:'order.dispatch';orderId:string;documentRef?:string;quantities?:{lotId:string;quantity:number}[];note?:string;doc?:{kind:DocKind;number?:string;date:string;shared?:boolean};correctionOf?:number;load?:DispatchLoadInput}
 | {type:'order.document';orderId:string;documentRef:string}
 | {type:'vehicle.add';vehicle:VehicleInput}
 | {type:'vehicle.update';vehicleId:string;vehicle:VehicleInput}
 | {type:'vehicle.active';vehicleId:string;active:boolean}
 | {type:'carichi.update';settings:CarichiSettingsInput}
 | {type:'order.customerRef';orderId:string;number:string;date?:string}
 | {type:'order.pallets';orderId:string;pallets:{items:{productId?:string;code?:string;cartons:number}[]}[]|null}
 | {type:'order.reschedule';orderId:string;day:string;reason?:string}
 /** Giro 4 (punto 9): piani e schede dei carichi mandati in stampa, nello stato invece che nel solo browser. */
 | {type:'load.printed';plans:{key:string;code:string}[];sheets:({orderId:string}&Omit<PrintedSheet,'at'>)[]}
 | {type:'load.plan';day:string;entries:{orderId:string;vehicleId?:string;stop?:number;doc?:{kind:DocKind;number:string;date:string}}[];clear?:string[]}
 | {type:'order.docFix';orderId:string;n:number;doc:{kind:DocKind;number:string;date:string};reason:string;responsible:string;wrongPrevious?:boolean;reuse?:boolean}
 | {type:'order.swapLot';orderId:string;fromLotId:string;toLotId:string;quantity:number;reason:string;restSame?:boolean}
 | {type:'order.keepLot';orderId:string;lotId:string}
 | {type:'order.fixShippedLot';orderId:string;n:number;fromLotId:string;toLotId:string;quantity:number;reason:string;responsible:string;load?:LoadInput}
 | {type:'epal.return';customerId:string;quantity:number;note?:string}
 | {type:'epal.adjust';customerId:string;delta:number;kind:'iniziale'|'rettifica';reason:string;responsible:string}
 | {type:'ts.send';groups:{orderIds:string[];kind:DocKind}[];manual?:boolean;via?:'ordseq'}
 | {type:'ts.issue';entries:{ref?:string;orderIds?:string[];kind?:DocKind;number:string;date:string;wrongPrevious?:boolean}[];source:'xml'|'mano'}
 | {type:'ts.cancel';orderIds:string[];reason?:string}
 | {type:'ts.fixDone';fixId:string;reason:string}
 | {type:'order.failedDelivery';orderId:string;n:number;reason:string;epalBack?:boolean}
 | {type:'order.notLeft';orderId:string;n:number;mode:'later'|'never';day?:string;where?:NotLeftWhere;reason:string}
 | {type:'production.start';code:string;operator:string;ident?:string;lotCode?:string;expiry?:string;continueLot?:boolean;labelId?:string;labelFileSha256?:string;counting?:'manual'|'device'}
 | {type:'labels.import';labels:LabelTemplate[]}
 | {type:'production.ident';sessionId:string;ident:string}
 | {type:'production.adjust';sessionId:string;delta:number;reason:string;responsible:string}
 | {type:'settings.update';settings:Omit<Settings,'labelPrint'>&{labelPrint?:'automatica'|'spenta'}}
 | {type:'production.count';sessionId:string;cartons:number}
 | {type:'production.close';sessionId:string;scrapCartons?:number;note?:string;override?:string;cartons?:number}
 | {type:'production.deviceClose';sessionId:string;eventId:string;cartons:number;counterStart:number;counterEnd:number;counterModulo?:number;closedAt:string;anomalies?:string[]};
/** device: richiesta autenticata da credenziale di dispositivo; devicesEnabled: esiste almeno un dispositivo attivo per la linea. */
export type Context = {now?:string;id?:()=>string;actor?:string;device?:{id:string;line?:string};devicesEnabled?:boolean;
 /** Profilo di accesso di chi registra (lo passa la rotta dell'API). Senza: come l'amministrazione (prove, modalità prova). */
 role?:'amministrazione'|'laboratorio';
 /**
  * Solo per le prove scritte prima del giro 2 (punto 8): partenza «consegniamo noi» senza il carico e riferimento libero su
  * un ordine nuovo mai passato a TeamSystem. Il server (commit) e la modalità prova non lo passano mai: lì vale la regola.
  */
 legacyDispatch?:true;
 /** Correzione giro 1: la conferma del carico (order.prepare) vuole il codice del foglio. Lo passano la rotta dell'API e la modalità prova; le prove di prima no. */
 sheetRequired?:true};
export class DomainError extends Error { code?:string; constructor(message:string,code?:string){super(message);this.name='DomainError';this.code=code;} }
const fail=(message:string,code?:string):never=>{throw new DomainError(message,code);};
export function initialState():State{return {products:[],lots:[],orders:[],sessions:[],audit:[]};}
/** Calendar arithmetic on YYYY-MM-DD days, independent of the local clock and of DST. */
export function addDays(day:string,days:number):string{
 const [y,m,d]=day.split('-').map(Number);return new Date(Date.UTC(y,m-1,d+days)).toISOString().slice(0,10);
}
let romeFormat:Intl.DateTimeFormat|undefined;
export function todayRome(value:string|Date=new Date()):string{
 romeFormat??=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'});
 const parts=romeFormat.formatToParts(new Date(value));
 return ['year','month','day'].map(type=>parts.find(p=>p.type===type)!.value).join('-');
}
/** UTC instant of 00:00 in Rome on `day` (exact on DST change days). */
export function romeDayStart(day:string):string{
 const base=Date.parse(day+'T00:00:00Z');
 for(const hours of [1,2]){const t=base-hours*3_600_000;if(todayRome(new Date(t))===day&&todayRome(new Date(t-1))!==day)return new Date(t).toISOString();}
 return new Date(base).toISOString();
}
/** Lotto di produzione: la data di produzione AAMMGG (2 ottobre 2026 → 261002), come sull'etichetta. */
export function productionLot(day:string):string{return day.slice(2).replaceAll('-','');}
/** Messaggio unico per un lotto scritto a mano non valido (decisione di Teo del 27/11/2026). */
export const PRODUCTION_LOT_FORMAT='Il lotto deve essere la data di produzione, 6 cifre: AAMMGG, es. 261127';
/** Giorno AAAA-MM-GG di un lotto AAMMGG (anni 2000–2099), oppure undefined se non sono 6 cifre o non è una data vera. */
export function productionLotDay(code:string):string|undefined{
 if(!/^\d{6}$/.test(code))return undefined;
 const year=2000+Number(code.slice(0,2)),month=Number(code.slice(2,4)),day=Number(code.slice(4,6));
 const date=new Date(Date.UTC(year,month-1,day));
 if(month<1||month>12||day<1||date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day)return undefined;
 return `${year}-${code.slice(2,4)}-${code.slice(4,6)}`;
}
/** Un lotto si può continuare dall'ultimo giorno di produzione dello stesso prodotto, al massimo 7 giorni prima (Teo, 28/11/2026). */
export const LOT_CONTINUE_DAYS=7;
/** Massimo dei cambi di IDENT. conservati nella lavorazione (i più vecchi restano nello storico). */
export const IDENT_CHANGES_KEPT=100;
/** IDENT.: va dentro un campo dell'etichetta ZPL (a 48 punti, prima del codice a barre): al massimo 8 caratteri, senza ^ ~ \ né a capo. */
export const IDENT_MAX=8;
export const IDENT_PATTERN=/^[A-Za-z0-9À-ÖØ-öø-ÿ .\/-]+$/;
export const IDENT_FORMAT='IDENT.: al massimo 8 caratteri tra lettere, cifre, spazio e / . -';
function identText(value:unknown):string{
 const ident=typeof value==='string'?value.trim():'';
 if(!ident||ident.length>IDENT_MAX||!IDENT_PATTERN.test(ident))fail(`${IDENT_FORMAT}.`);
 return ident;
}
export type LotChoice={day:string;lotCode:string;expiry:string;sessionId:string};
const latestOf=(rows:Session[]):Session|undefined=>rows.reduce<Session|undefined>((a,s)=>!a||s.startedAt>=a.startedAt?s:a,undefined);
/** Lavorazioni che fanno da proposta (lotto di oggi, «Continua»). Una lavorazione chiusa con 0 cartoni non ha prodotto
 * niente, così un avvio sbagliato si corregge; un lotto scritto a mano è un'eccezione di chi l'ha scritto e non passa
 * ai turni dopo (collaudo e simulazione della PR #91, 18/12/2026): chi non tocca niente riceve sempre il lotto del giorno. */
const proposes=(x:Session)=>!(x.status==='closed'&&x.cartons===0)&&!x.manualLot;
/** Lotto già usato oggi per questo prodotto: nello stesso giorno si propone un solo lotto. */
export function todayLotFor(state:State,productId:string,today:string):LotChoice|undefined{
 const s=latestOf(state.sessions.filter(x=>x.productId===productId&&x.day===today&&proposes(x)));
 return s&&{day:s.day,lotCode:s.lotCode,expiry:s.expiry,sessionId:s.id};
}
/** Lotto dell'ultimo giorno in cui il prodotto è stato fatto, prima di oggi ed entro LOT_CONTINUE_DAYS giorni. */
export function previousLotFor(state:State,productId:string,today:string):LotChoice|undefined{
 const from=addDays(today,-LOT_CONTINUE_DAYS);
 const rows=state.sessions.filter(x=>x.productId===productId&&x.day<today&&x.day>=from&&proposes(x));
 if(!rows.length)return undefined;
 const day=rows.reduce((last,x)=>x.day>last?x.day:last,rows[0].day);
 const s=latestOf(rows.filter(x=>x.day===day))!;
 return s&&{day:s.day,lotCode:s.lotCode,expiry:s.expiry,sessionId:s.id};
}
/** Lotto scritto a mano (Teo, 18/12/2026): al massimo 365 giorni fa, così un errore sull'anno o sul mese non passa. */
export const MANUAL_LOT_MAX_DAYS=365;
/** Il lotto scritto a mano vale anche se oggi l'articolo ha già un lotto (proposta del 18/12/2026, da confermare da Teo):
 * con false si torna a «un solo lotto per articolo e giorno» anche per il lotto scritto. */
export const MANUAL_LOT_OVER_TODAY=true;
/** Un lotto scritto NUOVO più vecchio di questi giorni ha la data a parole sul pulsante di avvio («… 261123 · 23 novembre»):
 * una cifra sbagliata (261123 invece di 261223) è spesso una data vera di un mese prima (simulazione della PR #91).
 * Niente secondo tocco: sulla Linea niente pulsanti, conferme o domande in più (Teo, 17/12/2026). */
export const MANUAL_LOT_WARN_DAYS=7;
/** ageDays: quanti giorni fa è la data del lotto (0 = oggi). */
export type ManualLot={lotCode:string;day:string;expiry:string;existing:boolean;ageDays:number};
/** Lotto FERMO per l'articolo: qualche cartone con quel codice è bloccato (richiamo, blocco, reso in quarantena). */
export function lotHeld(state:State,productId:string,code:string):boolean{return state.lots.some(l=>l.productId===productId&&l.code===code&&l.blocked>0);}
export const lotHeldText=(code:string)=>`Il lotto ${code} di questo articolo è FERMO (merce bloccata o reso): non si può usare per una produzione nuova. Scrivi un altro lotto o chiedi all’ufficio.`;
const itDay=(day:string)=>day.split('-').reverse().join('/');
/** Scadenza di un lotto già esistente per l'articolo: prima la lavorazione più recente con quel lotto, poi il magazzino. */
export function existingLotExpiry(state:State,productId:string,code:string):string|undefined{
 const s=latestOf(state.sessions.filter(x=>x.productId===productId&&x.lotCode===code));
 if(s)return s.expiry;
 const lots=state.lots.filter(l=>l.productId===productId&&l.code===code);
 return (lots.find(l=>!l.returnRef)??lots[0])?.expiry;
}
const MONTH_NAMES=['gennaio','febbraio','marzo','aprile','maggio','giugno','luglio','agosto','settembre','ottobre','novembre','dicembre'];
/** Data a parole: «23 novembre», con l'anno solo se non è quello di oggi («23 dicembre 2025»). */
export function wordDay(day:string,today:string):string{return `${Number(day.slice(8,10))} ${MONTH_NAMES[Number(day.slice(5,7))-1]}${day.slice(0,4)!==today.slice(0,4)?` ${day.slice(0,4)}`:''}`;}
/** Testo del pulsante di avvio con un lotto scritto a mano: per un lotto nuovo con più di MANUAL_LOT_WARN_DAYS giorni
 * aggiunge la data a parole, così un mese sbagliato si vede senza passi in più. Un lotto già esistente e valido no. */
export function manualLotStartText(m:ManualLot,today:string):string{return `Avvia produzione con il lotto ${m.lotCode}${!m.existing&&m.ageDays>MANUAL_LOT_WARN_DAYS?` · ${wordDay(m.day,today)}`:''}`;}
/** Lotto e scadenza che la finestra d'avvio dell'ufficio mostra prima dell'avvio: gli stessi che userà il server
 * (lotto già usato oggi, lotto continuato, lotto scritto con manualLotCheck, altrimenti il lotto di oggi). */
export function officeStartLot(state:State,productId:string,typed:string,continuing:boolean,today:string):{lotCode:string;expiry:string;manual:boolean;existing:boolean}{
 const todays=todayLotFor(state,productId,today);
 if(todays)return {lotCode:todays.lotCode,expiry:todays.expiry,manual:false,existing:true};
 const prev=continuing?previousLotFor(state,productId,today):undefined;
 if(prev)return {lotCode:prev.lotCode,expiry:prev.expiry,manual:false,existing:true};
 const months=state.products.find(p=>p.id===productId)?.shelfLifeMonths??DEFAULT_SHELF_LIFE_MONTHS;
 const c=typed.trim();const day=productionLotDay(c);
 if(!day)return {lotCode:productionLot(today),expiry:productionExpiry(today,months),manual:false,existing:false};
 const check=c===productionLot(today)?undefined:manualLotCheck(state,productId,c,today);
 if(check&&!('error' in check))return {lotCode:c,expiry:check.expiry,manual:true,existing:check.existing};
 return {lotCode:c,expiry:productionExpiry(day,months),manual:true,existing:false};
}
/** «Continua il lotto» che si può proporre: l'ultimo lotto entro LOT_CONTINUE_DAYS giorni, se non è FERMO (il server lo rifiuta). */
export function continuableLot(state:State,productId:string,today:string):LotChoice|undefined{
 const prev=todayLotFor(state,productId,today)?undefined:previousLotFor(state,productId,today);
 return prev&&!lotHeld(state,productId,prev.lotCode)?prev:undefined;
}
/** Finestra d'avvio dell'ufficio (revisione del reparto, 18/12/2026): il «Lotto diverso» si controlla subito come sull'iPad
 * (manualLotCheck), così un lotto futuro, FERMO o troppo vecchio si vede prima di Salva. Vuoto, meno di 6 cifre mentre
 * si scrive o il lotto di oggi: nessun problema. */
export function officeLotProblem(state:State,productId:string,typed:string,today:string):string|undefined{
 const c=typed.trim();
 if(!c||c===productionLot(today))return undefined;
 // Da 1 a 5 cifre «Conferma e avvia» resta spento con lo stesso messaggio dell'iPad (verificatore della PR #92).
 if(/^\d{1,5}$/.test(c))return MANUAL_LOT_SHORT_TEXT;
 const check=manualLotCheck(state,productId,c,today);
 return 'error' in check?check.error:undefined;
}
/** Messaggio del lotto scritto con meno di 6 cifre, uguale sull'iPad e nell'ufficio. */
export const MANUAL_LOT_SHORT_TEXT='Scrivi tutte e 6 le cifre del lotto.';
/** R2 nella finestra d'avvio dell'ufficio (verificatore della PR #92): se l'avvio userà il lotto di oggi (automatico o
 * scritto uguale nel «Lotto diverso») e quel lotto è FERMO, lo stesso avviso giallo dell'iPad. Non blocca l'avvio (il server
 * lo permette, come sull'iPad) e non chiede niente; con il lotto già usato oggi la riga sotto dice già dove si scrive un altro lotto. Con «Continua» o con un altro lotto valido scritto, nessun avviso. */
export function officeTodayLotHeld(state:State,productId:string,typed:string,continuing:boolean,today:string):string|undefined{
 const todays=todayLotFor(state,productId,today);
 if(!todays&&continuing&&continuableLot(state,productId,today))return undefined;
 const proposed=todays?.lotCode??productionLot(today);
 const c=todays?'':typed.trim();
 if(c&&c!==proposed&&!officeLotProblem(state,productId,c,today))return undefined;
 if(!lotHeld(state,productId,proposed))return undefined;
 return `Il lotto ${proposed} di oggi è FERMO (merce bloccata o reso): avviando, i cartoni nuovi entrano in quel lotto.${todays?'':' Se non va bene, scrivi un lotto diverso in «Lotto o scadenza diversi».'}`;
}
/** Lotto che l'avvio propone senza tocchi: quello già usato oggi, altrimenti quello di oggi («Continua» è una scelta a parte). */
export function proposedLot(state:State,productId:string,today:string):string{return todayLotFor(state,productId,today)?.lotCode??productionLot(today);}
/** Controllo del lotto scritto a mano, lo stesso sull'iPad e nel server: data vera AAMMGG, non futura, entro
 * MANUAL_LOT_MAX_DAYS giorni; scadenza = quella del lotto già esistente, altrimenti data del lotto + mesi dell'articolo
 * (oppure la scadenza scritta dall'ufficio); mai passata. Un errore è il testo da mostrare. */
export function manualLotCheck(state:State,productId:string,code:string,today:string,writtenExpiry?:string):ManualLot|{error:string}{
 const c=code.trim();const day=productionLotDay(c);
 if(!day)return {error:`${PRODUCTION_LOT_FORMAT}.`};
 if(day>today)return {error:`Il lotto ${c} è una data futura (${itDay(day)}): il lotto non può essere dopo oggi.`};
 if(day<addDays(today,-MANUAL_LOT_MAX_DAYS))return {error:`Il lotto ${c} è del ${itDay(day)}, più di ${MANUAL_LOT_MAX_DAYS} giorni fa: scrivi un lotto più recente.`};
 if(lotHeld(state,productId,c))return {error:lotHeldText(c)};
 const known=existingLotExpiry(state,productId,c);
 const months=state.products.find(p=>p.id===productId)?.shelfLifeMonths??DEFAULT_SHELF_LIFE_MONTHS;
 const expiry=writtenExpiry??known??productionExpiry(day,months);
 if(expiry<today)return {error:writtenExpiry!==undefined?'La scadenza della produzione non può essere passata.':known!==undefined?`Il lotto ${c} di questo articolo è scaduto il ${itDay(expiry)}: scrivi un altro lotto.`:`Con il lotto ${c} la scadenza sarebbe il ${itDay(expiry)}, già passata: scrivi un lotto più recente.`};
 return {lotCode:c,day,expiry,existing:known!==undefined,ageDays:Math.round((Date.parse(today)-Date.parse(day))/86400000)};
}
/** Codice articolo confrontato senza spazi e maiuscole/minuscole. */
const codeKey=(code:string)=>code.trim().toUpperCase();
/** Modelli del catalogo abbinati a un articolo: prima quelli stampabili, poi in ordine di id. */
export function labelsFor(state:State,code:string):LabelTemplate[]{
 const key=codeKey(code);
 return (state.labels??[]).filter(l=>l.codes.some(c=>codeKey(c)===key)).sort((a,b)=>Number(LABEL_PRINTABLE.includes(b.status))-Number(LABEL_PRINTABLE.includes(a.status))||a.id.localeCompare(b.id));
}
/** Articoli finiti abbinati a un modello: solo per codice articolo (non per EAN), la stessa regola di labelsFor. */
export function labelProducts(state:State,label:LabelTemplate):Product[]{
 const keys=new Set(label.codes.map(codeKey));
 return state.products.filter(p=>p.kind==='finished'&&keys.has(codeKey(p.code)));
}
/** Scadenza come si stampa sull'etichetta: gg/mm/aaaa. */
export function labelExpiryText(day:string):string{return day.split('-').reverse().join('/');}
/** La stampa automatica parte solo se è accesa, la lavorazione è contata dal ponte e il modello è stampabile. */
export function labelAutoPrint(state:State,status:LabelStatus,source:Session['source'],zplFile?:string,lotCode?:string):boolean{return state.settings?.labelPrint==='automatica'&&source==='device'&&LABEL_PRINTABLE.includes(status)&&Boolean(zplFile)&&(lotCode===undefined||Boolean(productionLotDay(lotCode)));}
/**
 * Il modello fissato nella lavorazione è ancora nel catalogo attuale, stampabile e abbinato a quell'articolo:
 * una voce di labelsFor(articolo) con lo stesso file e la stessa impronta. Si confronta il file, non l'id: un modello
 * usato da più di 20 articoli è diviso in voci «-2», «-3» che cambiano con la mappa.
 */
export function labelTemplateCurrent(state:State,label:SessionLabel,productCode:string):boolean{return Boolean(label.zplFile&&label.zplSha256&&labelsFor(state,productCode).some(l=>LABEL_PRINTABLE.includes(l.status)&&l.zplFile===label.zplFile&&l.zplSha256===label.zplSha256));}
/** La lavorazione che contiene questa etichetta (le etichette stanno solo nelle lavorazioni). */
const sessionOfLabel=(state:State,label:SessionLabel)=>state.sessions.find(x=>x.label===label);
/** La stampa automatica può preparare un nuovo invio per questa lavorazione adesso. */
const labelCanSend=(state:State,session:Session)=>Boolean(session.label?.auto&&state.settings?.labelPrint==='automatica'&&labelTemplateCurrent(state,session.label,session.productCode));
/**
 * L'invio da passare al ponte, oppure null. Vale solo se:
 * - la stampa è accesa adesso: spegnerla in Configurazione ferma subito anche la lavorazione in corso;
 * - è stato creato dopo l'ultimo cambio di IDENT. e porta l'IDENT. attuale: un IDENT. cambiato a stampa spenta (anche
 *   tornando a quello di prima, A → B → A) non fa ripartire l'etichetta vecchia quando la si riaccende;
 * - il modello è ancora stampabile e abbinato all'articolo nel catalogo attuale.
 */
export function labelJobDue(state:State,label:SessionLabel|undefined,session:Session|undefined=label?sessionOfLabel(state,label):undefined):LabelJob|null{
 if(!label||!session||session.label!==label||!labelCanSend(state,session))return null;
 const job=label.jobs.at(-1);if(!job||job.ident!==label.ident)return null;
 const lastChange=session.identChanges?.at(-1)?.at;
 return lastChange&&Date.parse(job.at)<Date.parse(lastChange)?null:job;
}
// Numero progressivo che non si ripete anche quando i job più vecchi escono dalla lista (LABEL_JOBS_KEPT).
const labelJob=(session:Session,kind:LabelJob['kind'],now:string,ident:string):LabelJob=>({id:`${session.id}:${session.label!.jobSeq=(session.label!.jobSeq??session.label!.jobs.length)+1}`,kind,at:now,notAfter:new Date(Date.parse(now)+LABEL_JOB_TTL_MS).toISOString(),ident});
const HEX64=/^[0-9a-f]{64}$/;
/** Nome del file ZPL sul PC: lettere, cifre e pochi segni; niente percorsi, «..», caratteri di controllo o nomi riservati di Windows
 * (anche COM¹, LPT²: \p{N} comprende gli apici). Stessa regola del ponte e del catalogo (bridge/core/zpl.mjs, ZPL_FILE_NAME). */
export const ZPL_FILE=/^(?!(?:CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])\.)[\p{L}\p{N} _().,'&+-]{1,155}\.zpl$/iu;
export function zplFileAccepted(name:string):boolean{return ZPL_FILE.test(name)&&!name.includes('..');}
/** Valida il catalogo importato: solo riferimenti brevi, nessun testo ZPL. */
export function cleanLabels(input:unknown):LabelTemplate[]{
 const rows:unknown[]=Array.isArray(input)&&input.length<=LABEL_CATALOG_MAX?input:fail(`Catalogo etichette: al massimo ${LABEL_CATALOG_MAX} modelli.`);
 const ids=new Set<string>();
 return rows.map((raw,index):LabelTemplate=>{
  const row=(raw&&typeof raw==='object'?raw:fail(`Catalogo etichette: riga ${index+1} non valida.`)) as Record<string,unknown>;
  const where=`Catalogo etichette, riga ${index+1}`;
  const id=text(row.id,`${where}: identificativo`,40);if(!/^[A-Za-z0-9_-]+$/.test(id))fail(`${where}: identificativo non valido.`);if(ids.has(id))fail(`${where}: identificativo ripetuto.`);ids.add(id);
  const status=row.status as LabelStatus;if(!LABEL_STATUSES.includes(status))fail(`${where}: stato non valido.`);
  const codes=Array.isArray(row.codes)&&row.codes.length<=20?row.codes.map(c=>text(c,`${where}: codice articolo`,80)):fail(`${where}: codici articolo non validi.`);
  const zplFile=row.zplFile===undefined||row.zplFile===''?undefined:text(row.zplFile,`${where}: file ZPL`,160);
  if(zplFile!==undefined&&!zplFileAccepted(zplFile))fail(`${where}: nome del file ZPL non valido.`);
  // Impronte in maiuscolo (PowerShell Get-FileHash) accettate e salvate in minuscolo.
  const hash=(v:unknown,name:string)=>v===undefined||v===''?undefined:typeof v==='string'&&HEX64.test(v.toLowerCase())?v.toLowerCase():fail(`${where}: ${name} non valida.`);
  const zplSha256=hash(row.zplSha256,'impronta del file ZPL');const nlblSha256=hash(row.nlblSha256,'impronta dell’etichetta');
  if(LABEL_PRINTABLE.includes(status)&&(!zplFile||!zplSha256))fail(`${where}: un modello stampabile richiede file ZPL e impronta.`);
  const expiryMonths=row.expiryMonths===undefined?undefined:number(row.expiryMonths,`${where}: mesi di scadenza`,1);if(expiryMonths!==undefined&&expiryMonths>60)fail(`${where}: mesi di scadenza non validi.`);
  const warnings=row.warnings===undefined?undefined:Array.isArray(row.warnings)&&row.warnings.length<=10?row.warnings.map(w=>text(w,`${where}: avviso`,200)):fail(`${where}: avvisi non validi.`);
  const folder=optionalText(row.folder,`${where}: cartella`)??'';const name=text(row.name,`${where}: nome`,120);const title=optionalText(row.title,`${where}: titolo`);
  if(folder.length>120||(title?.length??0)>160)fail(`${where}: testo troppo lungo.`);
  // I campi che arrivano al ponte o in etichetta non devono contenere comandi ZPL (gli avvisi restano solo nel gestionale).
  if([id,folder,name,title??'',...codes].some(s=>/[\^~]/.test(s)||/[\x00-\x1f]/.test(s)))fail(`${where}: il catalogo non può contenere ^, ~ o caratteri di controllo.`);
  return {id,folder,name,...(title?{title}:{}),codes,status,...(zplFile?{zplFile}:{}),...(zplSha256?{zplSha256}:{}),...(nlblSha256?{nlblSha256}:{}),...(expiryMonths?{expiryMonths}:{}),...(warnings?.length?{warnings}:{})};
 });
}
/** Scadenza: stesso giorno dopo N mesi; se quel giorno non esiste (29/02, 31) l'ultimo giorno del mese. */
export function productionExpiry(day:string,months:number):string{
 const [y,m,d]=day.split('-').map(Number);const total=m-1+months;const year=y+Math.floor(total/12);const month=((total%12)+12)%12;
 const last=new Date(Date.UTC(year,month+1,0)).getUTCDate();
 return `${year}-${String(month+1).padStart(2,'0')}-${String(Math.min(d,last)).padStart(2,'0')}`;
}
export const DEFAULT_SHELF_LIFE_MONTHS=12;
/** EAN-13 o EAN-8 con cifra di controllo corretta. */
export function eanValid(code:string):boolean{
 if(!/^(\d{8}|\d{13})$/.test(code))return false;
 const digits=[...code].map(Number);const check=digits.pop()!;
 const sum=digits.reverse().reduce((total,digit,i)=>total+digit*(i%2===0?3:1),0);
 return (10-sum%10)%10===check;
}
/** Articolo finito letto dal lettore: codice articolo oppure EAN dell'etichetta. */
export function productByScan(state:State,scanned:string){
 const value=scanned.trim().toUpperCase();
 // An exact article code wins over an EAN (EANs are unique and never equal to a code: see validateState).
 return state.products.find(p=>p.kind==='finished'&&p.code===value)??state.products.find(p=>p.kind==='finished'&&!!p.ean&&p.ean===value);
}
/** Area in cui la chiusura carica la produzione: solo quella scelta in Configurazione (nessuna scelta implicita). */
export function productionArea(state:State):string|undefined{return state.settings?.productionArea||undefined;}
// Merce già scaduta nell'inventario iniziale: non si carica (decisione di Teo del 01/12/2026, «Non caricarla»), nemmeno con
// «Carica comunque»; l'anteprima e lo storico la dicono «Scaduto: non caricato».
export const INVENTORY_MAX_ROWS=350;
/** Inventari ricordati (impronta e conteggi; le righe e le note sono nello storico). */
export const INVENTORY_IMPORTS_KEPT=50;
/** Note di un file, in tutto: vanno nello storico con le righe. */
export const INVENTORY_NOTES_MAX=20_000;
export const INVENTORY_COVERED_MAX=3000;
/** Dettaglio di un evento dello storico: il ripristino del backup non accetta di più (lib/server/backup.ts). */
export const AUDIT_DETAIL_MAX=4000;
/** Testo tagliato a `max` unità senza spezzare una coppia surrogata (emoji). */
export function safeSlice(text:string,max:number):string{
 if(text.length<=max)return text;
 const code=text.charCodeAt(max-1);return text.slice(0,code>=0xd800&&code<=0xdbff?max-1:max);
}
/** Riga di continuazione di un evento diviso su più righe (splitAuditDetail): non conta come operazione a sé. */
export const AUDIT_CONTINUATION_PREFIX='(continua ';
export function isAuditContinuation(entry:{detail:string}):boolean{return entry.detail.startsWith(AUDIT_CONTINUATION_PREFIX);}
/** Evento a cui appartiene una riga dello storico: l'id senza il «-NN» finale delle righe di un evento diviso. */
export function auditEventKey(entry:{id:string}):string{return entry.id.replace(/-\d{2}$/,'');}
/** Operazioni (eventi) fra le righe dello storico mostrate: mai 0 se c'è almeno una riga. */
export function auditEventCount(rows:{id:string}[]):number{return new Set(rows.map(auditEventKey)).size;}
/** Titolo breve di un evento per le sue righe di continuazione: il testo prima dei «:» se è corto, altrimenti l'inizio. */
export function auditTitle(detail:string):string{
 const colon=detail.indexOf(':');
 return colon>0&&colon<=60?detail.slice(0,colon):`${safeSlice(detail,40).trimEnd()}…`;
}
/**
 * Divide un dettaglio dello storico in parti entro `max` caratteri, di preferenza dopo «; » o un a capo, poi dopo «, », poi a uno
 * spazio, mai dentro una coppia surrogata. Più parti: «(1/n, continua)» in fondo alla prima, «(continua k/n · titolo)» all'inizio
 * delle altre, così una riga trovata con la ricerca dice a quale evento appartiene. Niente si perde.
 */
export function splitAuditDetail(text:string,max=AUDIT_DETAIL_MAX):string[]{
 if(text.length<=max)return [text];
 const title=auditTitle(text);
 const budget=max-title.length-30;const chunks:string[]=[];let rest=text;
 while(rest.length>budget){
  const window=safeSlice(rest,budget);
  const strong=Math.max(window.lastIndexOf('; ')+2,window.lastIndexOf('\n')+1);
  const comma=window.lastIndexOf(', ')+2;
  const space=window.lastIndexOf(' ')+1;
  const cut=strong>budget/2?strong:comma>budget/2?comma:space>budget/2?space:window.length;
  chunks.push(rest.slice(0,cut).trimEnd());rest=rest.slice(cut).trimStart();
 }
 if(rest)chunks.push(rest);
 const n=chunks.length;
 return chunks.map((c,i)=>i===0?`${c} (1/${n}, continua)`:`${AUDIT_CONTINUATION_PREFIX}${i+1}/${n} · ${title}) ${c}`);
}
export type InventoryRowPlan={row:number;code:string;lot:string;expiry:string;quantity:number;area:string;note:string;productId?:string;productName?:string;unit?:string;errors:string[];existing?:string;present:boolean;covered:boolean;expired:boolean;load:boolean;
 /** Perché una riga senza errori non si carica: scaduta (prima di tutto: non si carica mai), lotto presente, lotto già inventariato. */
 skip?:'scaduta'|'presente'|'inventariato'};
export type InventoryPlan={rows:InventoryRowPlan[];errors:number;fingerprint:string;alreadyLoaded?:InventoryImport;byProduct:{productId:string;code:string;name:string;unit:string;rows:number;quantity:number}[];loadRows:number;skipped:number;
 /** Righe non caricate: lotto presente con giacenza; solo già in un inventario prima (anche a zero); scadute non caricate. */
 skippedPresent:number;skippedCovered:number;skippedExpired:number;coveredTrimmed:boolean};
const ISO_DAY=/^\d{4}-\d{2}-\d{2}$/;
const isoDay=(value:string)=>ISO_DAY.test(value)&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
/** Impronta del contenuto (non della forma) di un inventario: righe ordinate, senza note né numeri di riga. Non è una firma di sicurezza. */
function inventoryFingerprint(rows:{code:string;lot:string;expiry:string;quantity:unknown;area:string}[]):string{
 const text=rows.map(r=>[r.code,r.lot,r.expiry,String(r.quantity),r.area.toLocaleLowerCase('it')].join('\u0001')).sort().join('\u0002');
 const fnv=(seed:number)=>{let h=seed>>>0;for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,0x01000193)>>>0;}return h.toString(16).padStart(8,'0');};
 return fnv(0x811c9dc5)+fnv(0x2a9f4c11)+'-'+String(rows.length);
}
const coveredKey=(productId:string,lot:string)=>`${productId}|${lot}`;
/** Motivi delle righe non caricate, per i testi: «2 lotti presenti con giacenza, 1 lotto già in un inventario». */
export function inventorySkipReasons(c:{skipped?:number;skippedPresent?:number;skippedCovered?:number;skippedExpired?:number}):string{
 const parts=[c.skippedPresent?`${c.skippedPresent} ${c.skippedPresent===1?'lotto presente':'lotti presenti'} con giacenza`:'',c.skippedCovered?`${c.skippedCovered} ${c.skippedCovered===1?'lotto':'lotti'} già in un inventario`:'',c.skippedExpired?`${c.skippedExpired} ${c.skippedExpired===1?'scaduta':'scadute'}`:''].filter(Boolean);
 return parts.length?parts.join(', '):'lotti già presenti';
}
/** Testo unico per un inventario già caricato (anteprima e server). */
export function inventoryAlreadyLoadedText(done:InventoryImport):string{
 return `Questo inventario è già stato caricato il ${labelExpiryText(todayRome(done.at))} (file «${done.file}»): allora ${done.rows===1?'1 riga caricata':`${done.rows} righe caricate`}${done.skipped?` e ${done.skipped===1?'1 non caricata':`${done.skipped} non caricate`} (${inventorySkipReasons(done)})`:''}. Niente si carica una seconda volta; le righe sono nello storico (Magazzino).`;
}
/**
 * Controlla le righe dell'inventario iniziale contro lo stato attuale, senza cambiare niente. Usata dall'anteprima e, uguale,
 * dall'azione inventory.import sul server. Per ogni riga: errori (allora nessuna riga si carica), lotto già presente con
 * giacenza o già in un inventario (di base non caricato, solo con la scelta della riga), scaduto (mai caricato).
 * L'anteprima vede solo lo stato operativo: un lotto vuoto archiviato con un'altra scadenza lo segnala il server alla conferma.
 */
export function planInventoryImport(state:State,input:unknown,today=todayRome()):InventoryPlan{
 if(!Array.isArray(input)||!input.length)fail('Inventario: nessuna riga da controllare.');
 const list=input as unknown[];
 if(list.length>INVENTORY_MAX_ROWS)fail(`Inventario: al massimo ${INVENTORY_MAX_ROWS} righe per file.`);
 const byCode=new Map(state.products.map(p=>[p.code.toUpperCase(),p]));const areas=knownAreas(state);const defaultArea=productionArea(state);
 const covered=new Set(state.inventoryCovered??[]);
 const text=(v:unknown)=>typeof v==='string'?v.trim():'';
 const loose=(v:unknown)=>typeof v==='string'?v.trim():typeof v==='number'&&Number.isFinite(v)?String(v):'';
 let notes=0;
 const rows:InventoryRowPlan[]=list.map((raw,index)=>{
  const r=(raw&&typeof raw==='object'?raw:{}) as Partial<InventoryRowInput>;const errors:string[]=[];
  const row=Number.isSafeInteger(r.row)&&(r.row as number)>0?r.row as number:index+1;
  // Problemi di cella già trovati leggendo il file: sono gli errori di quei campi.
  const issues=(Array.isArray(r.issues)?r.issues:[]).filter(i=>i&&typeof i==='object'&&typeof i.text==='string').slice(0,6);
  const flagged=(field:InventoryField)=>issues.some(i=>i.field===field);
  for(const i of issues)errors.push(i.text.slice(0,200));
  // Codice e lotto solo come testo, come il carico manuale.
  const code=text(r.code).toUpperCase();const lot=text(r.lot);const expiry=loose(r.expiry);const note=loose(r.note);const areaText=loose(r.area);
  const product=code?byCode.get(code):undefined;
  if(!flagged('code')){if(r.code!==undefined&&typeof r.code!=='string')errors.push('codice articolo non valido: scrivilo come testo.');else if(!code)errors.push('manca il codice articolo.');else if(!product)errors.push(`l’articolo ${code} non è nel catalogo.`);}
  if(!flagged('lot')){
   if(r.lot!==undefined&&typeof r.lot!=='string')errors.push('lotto non valido: scrivilo come testo.');
   else if(!lot)errors.push('manca il lotto.');
   else if(lot.length>80||/[\x00-\x1f]/.test(lot))errors.push('lotto troppo lungo o con caratteri non validi (al massimo 80 caratteri).');
   // Excel ha trasformato il lotto in numero: sarebbe un lotto nuovo e sfuggirebbe al controllo dei lotti già presenti.
   else if(/^\d+[.,]0+$/.test(lot))errors.push(`lotto con decimali («${lot}»): Excel l’ha trasformato in numero, scrivilo come testo.`);
   else if(/^\d+(?:[.,]\d+)?E[+-]\d+$/i.test(lot))errors.push(`lotto in notazione scientifica («${lot}»): Excel l’ha trasformato in numero, ripristina il lotto completo come testo.`);
  }
  if(!flagged('expiry')){
   if(!expiry){if(!product||product.kind!=='packaging')errors.push('manca la scadenza (gg/mm/aaaa). È facoltativa solo per gli imballaggi.');}
   else if(!isoDay(expiry))errors.push(`scadenza «${expiry}» non valida: scrivila come gg/mm/aaaa (es. 30/11/2027).`);
  }
  const quantity=typeof r.quantity==='number'?r.quantity:NaN;
  if(!flagged('quantity')&&(!Number.isSafeInteger(quantity)||quantity<1||quantity>1_000_000_000))errors.push(`quantità «${loose(r.quantity)||'vuota'}» non valida: scrivi un numero intero da 1 in su${product?` (in ${product.unit})`:''}, senza decimali.`);
  let area=areaText;
  if(!flagged('area')){
   if(!areaText){if(defaultArea)area=defaultArea;else errors.push('area vuota e area di produzione non impostata in Configurazione: scrivi l’area.');}
   else{const known=areas.find(a=>a.toLocaleLowerCase('it')===areaText.toLocaleLowerCase('it'));if(known)area=known;else errors.push(`area «${areaText}» sconosciuta: usa ${areas.length?areas.map(a=>`«${a}»`).join(', '):'un’area già presente'}.`);}
  }
  if(!flagged('note')){if(note.length>300)errors.push('nota troppo lunga (al massimo 300 caratteri).');else if(note&&(notes+=note.length)>INVENTORY_NOTES_MAX)errors.push(`note troppo lunghe nel file: in tutto al massimo ${INVENTORY_NOTES_MAX.toLocaleString('it-IT')} caratteri (superato a questa riga).`);}
  // Un lotto ha una sola scadenza: stesse regole del carico manuale (lotti, lavorazione in corso e lavorazioni chiuse).
  // Con la scadenza vuota solo per gli imballaggi, dove è ammessa; il confronto è sul testo.
  if(product&&lot&&(isoDay(expiry)||(expiry===''&&product.kind==='packaging'))){
   const other=state.lots.find(l=>l.productId===product.id&&l.code===lot&&l.expiry!==expiry);
   const produced=state.sessions.find(x=>x.productId===product.id&&x.lotCode===lot&&x.expiry!==expiry);
   const shown=(day:string)=>day?labelExpiryText(day):'non indicata';
   if(other)errors.push(`il lotto ${lot} è già presente con scadenza ${shown(other.expiry)}: usa la stessa scadenza.`);
   else if(produced)errors.push(`il lotto ${lot} è stato prodotto con scadenza ${shown(produced.expiry)}: usa la stessa scadenza.`);
  }
  // Lotto della lavorazione aperta: i suoi cartoni entrano in magazzino alla chiusura. Errore, non si scavalca.
  if(product&&lot&&state.sessions.some(x=>x.status==='active'&&x.productId===product.id&&x.lotCode===lot))errors.push('lotto in lavorazione adesso: i cartoni entrano in magazzino alla chiusura; chiudi la lavorazione prima dell’inventario.');
  const present=product&&lot?state.lots.filter(l=>l.productId===product.id&&l.code===lot&&l.quantity>0):[];
  const before=product&&lot&&covered.has(coveredKey(product.id,lot));
  const existing=[present.length?`lotto già presente nel gestionale: ${present.map(l=>`${l.quantity} ${product!.unit} in ${l.area}`).join(', ')}`:'',before?`lotto già in un inventario caricato prima${present.length?'':' (oggi a zero: la merce può essere partita)'}`:''].filter(Boolean).join('; ');
  const expired=Boolean(expiry&&isoDay(expiry)&&expiry<today);
  return {row,code,lot,expiry,quantity:Number.isSafeInteger(quantity)?quantity:0,area,note,...(product?{productId:product.id,productName:product.name,unit:product.unit}:{}),errors,...(existing?{existing}:{}),present:present.length>0,covered:Boolean(before),expired,load:false};
 });
 // Nello stesso file: una riga per articolo + lotto + area, e una sola scadenza per articolo + lotto.
 const seenPlace=new Map<string,number>();const seenExpiry=new Map<string,{expiry:string;row:number}>();
 for(const r of rows){
  if(!r.productId||!r.lot)continue;
  const place=`${r.productId}\u0001${r.lot}\u0001${r.area.toLocaleLowerCase('it')}`;const first=seenPlace.get(place);
  if(first!==undefined)r.errors.push(`riga doppia: stesso articolo, lotto e area della riga ${first}. Scrivi una riga sola con la quantità totale.`);else seenPlace.set(place,r.row);
  const lotKey=`${r.productId}\u0001${r.lot}`;const seen=seenExpiry.get(lotKey);
  if(seen&&seen.expiry!==r.expiry)r.errors.push(`il lotto ${r.lot} ha un’altra scadenza alla riga ${seen.row}: un lotto ha una sola scadenza.`);else if(!seen)seenExpiry.set(lotKey,{expiry:r.expiry,row:r.row});
 }
 rows.forEach((r,i)=>{
  if(r.errors.length)return;
  const forced=(list[i] as Partial<InventoryRowInput>|null)?.loadExisting===true;
  r.load=!r.expired&&(!r.existing||forced);
  if(!r.load)r.skip=r.expired?'scaduta':r.present?'presente':'inventariato';
 });
 const totals=new Map<string,InventoryPlan['byProduct'][number]>();
 for(const r of rows){if(!r.load||!r.productId)continue;const t=totals.get(r.productId)??{productId:r.productId,code:r.code,name:r.productName??'',unit:r.unit??'',rows:0,quantity:0};t.rows++;t.quantity+=r.quantity;totals.set(r.productId,t);}
 const fingerprint=inventoryFingerprint(rows);const alreadyLoaded=(state.inventoryImports??[]).find(i=>i.fingerprint===fingerprint);
 return {rows,errors:rows.filter(r=>r.errors.length).length,fingerprint,...(alreadyLoaded?{alreadyLoaded}:{}),byProduct:[...totals.values()].sort((a,b)=>a.code.localeCompare(b.code)),loadRows:rows.filter(r=>r.load).length,skipped:rows.filter(r=>!r.errors.length&&!r.load).length,
  skippedPresent:rows.filter(r=>r.skip==='presente').length,skippedCovered:rows.filter(r=>r.skip==='inventariato').length,
  skippedExpired:rows.filter(r=>r.skip==='scaduta').length,coveredTrimmed:state.inventoryCoveredTrimmed===true};
}
/** History filters: days are Rome calendar days, both ends included. */
export type AuditGroup='corrections'|'production'|'inventory'|'orders'|'catalog';
/** Operation prefixes per history tab. «Correzioni» = carton corrections and stock adjustments (also listed in their own tab). */
export const AUDIT_GROUP_PREFIX:Record<AuditGroup,string[]>={corrections:['production.adjust','lot.adjust','epal.adjust','order.docFix','order.fixShippedLot'],production:['production.'],inventory:['lot.','inventory.','pallet.'],orders:['order.','customer.','load.','epal.','ts.','carryover.'],catalog:['product.','settings.','vehicle.','carichi.','catalog.']};
export type AuditFilter={from?:string;to?:string;q?:string;group?:AuditGroup};
export function auditGroupOf(action:string):AuditGroup|undefined{
 return (Object.keys(AUDIT_GROUP_PREFIX) as AuditGroup[]).find(g=>AUDIT_GROUP_PREFIX[g].some(prefix=>action.startsWith(prefix)));
}
export function auditBounds(filter:Pick<AuditFilter,'from'|'to'>):{fromAt?:string;toAt?:string}{
 if(filter.from)date(filter.from,'Dal giorno');if(filter.to)date(filter.to,'Al giorno');
 if(filter.from&&filter.to&&filter.from>filter.to)fail('Il primo giorno deve essere precedente o uguale all’ultimo.');
 return {...(filter.from?{fromAt:romeDayStart(filter.from)}:{}),...(filter.to?{toAt:romeDayStart(addDays(filter.to,1))}:{})};
}
/** Predicate for a filter: bounds computed once, then applied to many entries. */
export function auditFilter(filter:AuditFilter):(entry:Audit)=>boolean{
 const {fromAt,toAt}=auditBounds(filter);const q=filter.q?.trim().toLocaleLowerCase('it');const prefixes=filter.group?AUDIT_GROUP_PREFIX[filter.group]:[];
 return entry=>(!fromAt||entry.at>=fromAt)&&(!toAt||entry.at<toAt)&&(!prefixes.length||prefixes.some(prefix=>entry.action.startsWith(prefix)))&&(!q||entry.detail.toLocaleLowerCase('it').includes(q));
}
export function auditMatches(entry:Audit,filter:AuditFilter):boolean{return auditFilter(filter)(entry);}
function text(value:unknown,name:string,max=160):string{
 if(typeof value!=='string'||!value.trim()||value.trim().length>max)fail(`${name}: inserisci un valore valido (massimo ${max} caratteri).`);
 return (value as string).trim();
}
function number(value:unknown,name:string,min=0):number{
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>1_000_000_000)fail(`${name}: inserisci un numero intero valido, almeno ${min}.`);
 return value as number;
}
function category(value:unknown):string{
 if(value===undefined)return '';
 if(typeof value!=='string'||value.trim().length>120)fail('Categoria: inserisci un testo di massimo 120 caratteri.');
 return (value as string).trim();
}
function price(value:unknown,name:string):number|null{
 if(value===undefined||value===null)return null;
 if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>999_999.999)fail(`Prezzo «${name}»: inserisci un valore da 0 a 999.999,999 oppure lascia vuoto.`);
 const scaled=(value as number)*1000;
 // Permit binary floating-point representation noise, never silently drop a fourth decimal.
 if(Math.abs(scaled-Math.round(scaled))>Math.max(1e-9,Number.EPSILON*Math.abs(scaled)*4))fail(`Prezzo «${name}»: sono consentiti al massimo 3 decimali.`);
 return Math.round(scaled)/1000;
}
/** Pagina di prima del listino (criterio 7 del giudice listino): manda i tre prezzi con i nomi di prima. */
/** Riporti (PR F, F15): pagina senza la scelta dei riporti, riporti cambiati nel frattempo, interruttore spento. */
const CARRY_OLD_PAGE='Pagina non aggiornata: ricarica la pagina (F5). Il cliente ha dei riporti in attesa da sistemare in questo ordine.';
const CARRY_CHANGED='I riporti del cliente sono cambiati: ricarica la pagina (F5) e scegli di nuovo.';
const CARRY_OFF='Il riporto al prossimo ordine è spento (Configurazione → Carichi).';
const CARRY_HAND='Il riporto si fa solo per i clienti dell’anagrafica.';
const OLD_PRICE_PAGE='Pagina non aggiornata: ricarica la pagina (F5). I prezzi ora stanno nei listini da 1 a 8.';
/** R9 del giudice listino: a mano si cambia solo il prezzo nell'ordine, quelli del catalogo arrivano dall'importazione. */
const PRICES_BY_IMPORT='I prezzi, l’IVA e l’unità di misura di TeamSystem si cambiano solo importando il listino, non dalla scheda dell’articolo.';
/** Stesse unità scritte in modi diversi nei file di TeamSystem (fascicolo 14/12, ore 13:30: «pz»/«PZ», «l»/«lt», CR/CT/CRT). */
const UNIT_SAME:Record<string,string>={crt:'crt',cr:'crt',ct:'crt',cartone:'crt',cartoni:'crt',pz:'pz',pezzo:'pz',pezzi:'pz',nr:'pz',numero:'pz',l:'lt',lt:'lt',litro:'lt',litri:'lt',kg:'kg'};
/** Unità di misura di TeamSystem come si salva: minuscola, senza punti e spazi ai lati, «l» → «lt». */
/** Elenco «da sistemare»: forma e limiti (righe del file, codice, descrizione e motivo corti). */
function priceToFixRows(value:unknown):PriceToFix[]{
 if(!Array.isArray(value)||value.length>PRICE_TO_FIX_MAX)fail(`Elenco «da sistemare» del listino: al massimo ${PRICE_TO_FIX_MAX} righe.`);
 const str=(v:unknown,max:number,empty=false)=>typeof v==='string'&&v.length<=max&&(empty||v.trim().length>0);
 return (value as PriceToFix[]).map(r=>{
  if(!r||typeof r!=='object'||!Number.isSafeInteger(r.row)||r.row<1||!str(r.code,80,true)||(r.name!==undefined&&!str(r.name,160,true))||!str(r.text,400))fail('Elenco «da sistemare» del listino: riga non valida.');
  return {row:r.row,code:r.code,...(r.name?{name:r.name}:{}),text:r.text};
 });
}
export function tsUnitText(unit:string):string{const t=unit.trim().toLowerCase().replace(/\.+$/,'');return t==='l'?'lt':t;}
/** Vero se due unità sono la stessa (CR e CRT, KG e kg, l e lt); un'unità sconosciuta è uguale solo a sé stessa. */
export function sameUnit(a:string,b:string):boolean{const key=(u:string)=>{const t=tsUnitText(u);return UNIT_SAME[t]??t;};return key(a)===key(b);}
function priceListKey(key:string):PriceListKey{
 if(!(PRICE_LISTS as readonly string[]).includes(key))fail(`Listino ${key}: i listini vanno da 1 a 8.`);
 return key as PriceListKey;
}
/** Listini dopo un ingresso: le chiavi presenti cambiano (null toglie il prezzo), le altre restano. */
function mergePriceLists(before:Partial<Record<PriceListKey,number>>,input:unknown):Partial<Record<PriceListKey,number>>{
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Listini: dati non validi.');
 const out={...before};
 for(const [k,v] of Object.entries(input as Record<string,unknown>)){const key=priceListKey(k);const value=price(v,`Listino ${key}`);if(value===null)delete out[key];else out[key]=value;}
 return out;
}
function vatRateValue(value:unknown):number|null{
 if(value===undefined||value===null||value==='')return null;
 if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>100||Math.abs(value*100-Math.round(value*100))>1e-6)fail('Aliquota IVA: un numero da 0 a 100, al massimo 2 decimali.');
 return Math.round((value as number)*100)/100;
}
function tsUnitValue(value:unknown):string|undefined{
 if(value===undefined||value===null||value==='')return undefined;
 if(typeof value!=='string'||!value.trim()||value.trim().length>20)fail('Unità di misura di TeamSystem: da 1 a 20 caratteri.');
 return tsUnitText(value as string);
}
/**
 * Listini, IVA e unità di TeamSystem di un articolo. Con prices = false (scheda dell'articolo) restano quelli salvati:
 * se l'ingresso li cambia, rifiuto (R9). I campi di prima si convertono nei listini 3, 5 e 7 e spariscono.
 */
function productPriceFields(input:ProductInput,previous:Product|undefined,prices:boolean):Partial<ProductInput>{
 const raw=input as Record<string,unknown>;
 if(LEGACY_FIELDS.some(field=>raw[field]!==undefined))fail(OLD_PRICE_PAGE);
 const out:Partial<ProductInput>={};
 for(const field of LEGACY_FIELDS)if(previous&&Object.hasOwn(previous,field))out[field]=undefined;
 const before=previous?productPriceLists(previous):{};
 const lists=input.priceLists===undefined?before:mergePriceLists(before,input.priceLists);
 const vat=input.vatRate===undefined?(previous?.vatRate??null):vatRateValue(input.vatRate);
 const unit=input.tsUnit===undefined?previous?.tsUnit:tsUnitValue(input.tsUnit);
 if(!prices&&(JSON.stringify(lists)!==JSON.stringify(before)||vat!==(previous?.vatRate??null)||unit!==previous?.tsUnit))fail(PRICES_BY_IMPORT);
 if(Object.keys(lists).length)out.priceLists=lists;else if(previous?.priceLists!==undefined)out.priceLists=undefined;
 if(vat!==null)out.vatRate=vat;else if(previous?.vatRate!==undefined)out.vatRate=undefined;
 if(unit!==undefined)out.tsUnit=unit;else if(previous?.tsUnit!==undefined)out.tsUnit=undefined;
 return out;
}
/** Interruttore spento: i tre prezzi come su main 8e04a3f (assente = invariato, null o vuoto = nessun prezzo). */
function legacyPriceFields(input:ProductInput,previous:Product|undefined):Partial<ProductInput>{
 if(input.vatRate!==undefined||input.tsUnit!==undefined)fail(`Pagina non aggiornata: ricarica la pagina (F5). ${TS_PRICES_OFF}`);
 // Il file del catalogo di questa versione porta «Listino 3», «Listino 5», «Listino 7»: sono i tre prezzi di prima; gli altri
 // listini con un prezzo non si salvano da spento.
 const lists=(input.priceLists??{}) as Record<string,unknown>;
 for(const [k,v] of Object.entries(lists))if(v!==null&&v!==undefined&&!LEGACY_FIELDS.some(f=>LEGACY_PRICE_FIELDS[f]===k))fail(`Listino ${k}: ${TS_PRICES_OFF}`);
 // Stesso ordine dei campi di main; nei messaggi il numero del listino, mai un nome (i nomi stanno solo nei dati).
 const out:Partial<ProductInput>={};
 for(const field of (['3','7','5'] as const).map(n=>LEGACY_FIELDS.find(f=>LEGACY_PRICE_FIELDS[f]===n)!)){
  const fromList=Object.hasOwn(lists,LEGACY_PRICE_FIELDS[field])?lists[LEGACY_PRICE_FIELDS[field]]:undefined;
  const value=input[field]!==undefined?input[field]:fromList!==undefined?fromList:previous?.[field];
  out[field]=price(value,`Listino ${LEGACY_PRICE_FIELDS[field]}`);
 }
 return out;
}
/** Vero se listini, IVA o unità di TeamSystem sono diversi da quelli salvati (per la data «aggiornato al»). */
function pricesChanged(previous:Product|undefined,next:Partial<ProductInput>):boolean{
 return JSON.stringify(previous?productPriceLists(previous):{})!==JSON.stringify(productPriceLists(next))||(previous?.vatRate??null)!==(next.vatRate??null)||previous?.tsUnit!==next.tsUnit;
}
/**
 * One validator for manual entry, editing and import. Missing optional update fields retain their values.
 * options.prices: listini, IVA e unità di TeamSystem si possono cambiare (importazioni); di base no (scheda dell'articolo).
 */
export function normalizeProduct(input:ProductInput,previous?:Product,options:{prices?:boolean;legacy?:boolean}={}):ProductInput{
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Dati articolo mancanti o non validi.');
 // Absent kind/minStock (e.g. column missing from an import) keep the stored value; new articles default to finished / 0.
 const kind=input.kind===undefined?(previous?.kind??'finished'):input.kind;const minStock=input.minStock===undefined?(previous?.minStock??0):input.minStock;
 if(!['finished','raw','packaging'].includes(kind))fail('Tipologia articolo non valida.');
 const enteredUnit=text(input.unit,'Unità di misura',40);
 const unit=enteredUnit.toUpperCase()==='CRT'?'CRT':enteredUnit;
 const unitsPerBox=number(input.unitsPerBox,'Unità di magazzino per cartone',1);
 if(unit==='CRT'&&unitsPerBox!==1)fail('Con unità CRT la giacenza è già in cartoni: imposta 1 unità di magazzino per cartone.');
 return {
  code:text(input.code,'Codice articolo',80).toUpperCase(),name:text(input.name,'Nome articolo'),kind,unit,unitsPerBox,minStock:number(minStock,'Scorta minima'),
  category:category(input.category===undefined?previous?.category:input.category),
  // Interruttore del listino spento (legacy): i tre prezzi di prima come su main 8e04a3f; listini, IVA e unità di TeamSystem
  // salvati restano com'erano e non arrivano da qui.
  ...(options.legacy?legacyPriceFields(input,previous):productPriceFields(input,previous,options.prices===true)),
  ...labelFields(input,previous),
  ...palletFields(input,previous),
 };
}
/** Campi dell'etichetta: facoltativi; se mancano (es. import senza colonne) restano quelli salvati; vuoto o null li cancella. */
function labelFields(input:ProductInput,previous?:Product):Partial<ProductInput>{
 const pick=<K extends keyof ProductInput>(key:K)=>input[key]===undefined?previous?.[key]:input[key];
 const out:Partial<ProductInput>={};
 const cleared=(key:keyof ProductInput)=>{const value=pick(key);if(value===null||(value as unknown)===''){(out as Record<string,unknown>)[key]=undefined;return true;}return value===undefined;};
 const ean=pick('ean');if(!cleared('ean')){if(typeof ean!=='string'||!eanValid(ean.trim()))fail('EAN: inserisci 13 (o 8) cifre con la cifra di controllo corretta, come sotto il codice a barre.');out.ean=(ean as string).trim();}
 const positive=(key:'piecesPerCarton'|'pieceWeightG'|'shelfLifeMonths',name:string,max:number)=>{const value=pick(key);if(cleared(key))return;if(typeof value!=='number'||!Number.isSafeInteger(value)||value<1||value>max)fail(`${name}: inserisci un numero intero da 1 a ${max}.`);out[key]=value as number;};
 positive('piecesPerCarton','Pezzi per cartone',100_000);positive('pieceWeightG','Peso di un pezzo (g)',100_000);positive('shelfLifeMonths','Durata (mesi)',120);
 const longText=(key:'labelDescription'|'ingredients'|'storage',name:string,max:number)=>{if(cleared(key))return;const t=optionalText(pick(key),name,max);out[key]=t||undefined;};
 // Limits sized for the 2 MB operating state (350 products are never archived).
 longText('labelDescription','Descrizione in etichetta',160);longText('ingredients','Ingredienti e allergeni',700);longText('storage','Conservazione e uso',250);
 return out;
}
/**
 * Perché codice, tipo, unità e confezionamento di un articolo sono bloccati (F1 e A56-1, decisione di Teo del 07/12/2026,
 * «Sbloccalo da solo»).
 * - 'storico', per sempre: lotti (anche esauriti, anche in archivio: li ricorda inUse), lavorazioni, movimenti. inUse si
 *   accende alla prima entrata, carico o lavorazione e non si spegne mai; resta acceso anche quello di prima, quando lo
 *   accendeva il «da produrre».
 * - 'ordine', solo dal vivo: una parte «da produrre» in un ordine aperto. Il blocco finisce da solo con l'annullamento;
 *   un ordine non parte del tutto finché ha un «da produrre», e la merce che lo copre è un lotto ('storico').
 *   Il «da produrre» non accende più inUse.
 */
export function productLockReason(state:Pick<State,'lots'|'sessions'|'orders'>&Partial<Pick<State,'carryovers'>>,product:Pick<Product,'id'|'inUse'>):'storico'|'ordine'|null{
 if(product.inUse||state.lots.some(lot=>lot.productId===product.id)||state.sessions.some(session=>session.productId===product.id))return 'storico';
 // Le righe degli ordini aperti puntano a lotti dello stato operativo: le copre già il controllo dei lotti qui sopra.
 // Un riporto in attesa (PR F) è un da produrre messo da parte: blocca come quello di un ordine aperto.
 return state.orders.some(order=>activeOrder(order)&&Array.isArray(order.toProduce)&&order.toProduce.some(x=>x?.productId===product.id))||(Array.isArray(state.carryovers)&&state.carryovers.some(c=>c?.productId===product.id))?'ordine':null;
}
export function productReferenced(state:Pick<State,'lots'|'sessions'|'orders'>,product:Pick<Product,'id'|'inUse'>):boolean{return productLockReason(state,product)!==null;}
function assertProductUpdateAllowed(state:State,previous:Product,next:ProductInput):void{
 const reason=productLockReason(state,previous);
 if(!reason||!(['code','unit','unitsPerBox','kind'] as const).some(key=>previous[key]!==next[key]))return;
 if(reason==='storico')fail(`L’articolo ${previous.code} è già stato usato (lotti, lavorazioni o un «da produrre» registrato prima di questa versione): codice, tipo, unità e confezionamento non possono essere modificati. Puoi aggiornare descrizione, categoria, scorta minima e pedana.`);
 const order=state.orders.find(o=>activeOrder(o)&&(o.toProduce??[]).some(x=>x.productId===previous.id));
 if(!order)fail(`L’articolo ${previous.code} è in un riporto in attesa: codice, tipo, unità e confezionamento restano bloccati finché il riporto non entra in un ordine o non viene annullato. Puoi aggiornare descrizione, categoria, scorta minima e pedana.`);
 fail(`L’articolo ${previous.code} è da produrre nell’ordine aperto di ${order!.customer}: codice, tipo, unità e confezionamento restano bloccati finché l’ordine non è annullato; quando la merce viene prodotta restano bloccati per sempre. Puoi aggiornare descrizione, categoria, scorta minima e pedana.`);
}
function date(value:unknown,name:string,allowEmpty=false):string{
 if(allowEmpty&&value==='')return '';
 const s=text(value,name,10); const parsed=new Date(s);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==s)fail(`${name}: data non valida.`);
 return s;
}
function array(value:unknown,name:string,max:number):asserts value is unknown[]{if(!Array.isArray(value)||!value.length||value.length>max)fail(`${name}: inserisci da 1 a ${max} righe.`);}
export function activeOrder(order:Order){return order.status!=='cancelled'&&order.status!=='dispatched';}
/**
 * «Annulla pronto e blocca» (decisione di Teo del 15/12/2026): gli ordini pronti con merce non partita del lotto. `stop`
 * quando uno ha già il documento emesso in TeamSystem: lì non si tocca niente da qui (prima la correzione in TeamSystem).
 * Prova: tests/block-ready.test.ts.
 */
export function blockReadyOrders(state:State,lotId:string):{orders:{id:string;customer:string;quantity:number}[];stop?:string}{
 const orders=state.orders.filter(o=>o.status==='prepared').map(o=>({id:o.id,customer:o.customer,quantity:o.lines.filter(l=>l.lotId===lotId).reduce((t,l)=>t+Math.max(0,l.quantity-l.shipped),0),ts:o.ts})).filter(x=>x.quantity>0);
 const emitted=orders.find(o=>o.ts?.number);
 const list=orders.map(({id,customer,quantity})=>({id,customer,quantity}));
 if(emitted?.ts)return {orders:list,stop:`L’ordine ${emitted.customer} ha già ${docWords(emitted.ts.kind).il} ${tsDocName(emitted.ts)} ${docWords(emitted.ts.kind).emesso} in TeamSystem: da qui non si tocca. Correggi prima in TeamSystem (annulla o rifai il documento), poi «Annulla pronto» nella scheda dell’ordine e blocca il lotto.`};
 return {orders:list};
}
/**
 * Quantità bloccata più alta che il blocco normale accetta senza toccare gli ordini pronti (collaudo del 15/12/2026): la
 * merce bloccata prende prima la parte libera e poi quella degli ordini non pronti, come `release` in lot.block. Fino a qui
 * «Annulla pronto e blocca» non serve ed è rifiutato; sopra serve. Prova: tests/block-ready.test.ts, casi 14 e 15.
 */
export function blockReadyLimit(state:State,lotId:string):number{
 const lot=state.lots.find(l=>l.id===lotId);if(!lot)return 0;
 const open=state.orders.filter(o=>activeOrder(o)&&o.status!=='prepared').reduce((t,o)=>{const line=o.lines.find(l=>l.lotId===lotId&&l.quantity>l.shipped);return t+(line?line.quantity-line.shipped:0);},0);
 return Math.min(lot.quantity,lot.quantity-(reservationIndex(state).get(lotId)??0)+open);
}
/**
 * Dopo «Annulla pronto e blocca» (collaudo del 15/12/2026, rompi.log caso 13): gli ordini che hanno preso subito altri lotti
 * dello stesso articolo. Il messaggio a video lo dice, perché il foglio del magazzino va ristampato. Prova: caso 16.
 */
export function blockReadyTaken(before:State,after:State,orderIds:readonly string[]):string{
 const parts:string[]=[];
 for(const id of orderIds){
  const was=before.orders.find(o=>o.id===id);const now=after.orders.find(o=>o.id===id);if(!was||!now)continue;
  const old=new Set(was.lines.map(l=>l.lotId));
  const codes=[...new Set(now.lines.filter(l=>!old.has(l.lotId)).map(l=>after.lots.find(x=>x.id===l.lotId)?.code??'lotto archiviato'))];
  if(codes.length)parts.push(`${now.customer} (${codes.length===1?'lotto':'lotti'} ${codes.join(', ')})`);
 }
 return parts.length?`${parts.length===1?'L’ordine ha':'Gli ordini hanno'} preso subito altri lotti: ${parts.join('; ')}. Ristampa il foglio del magazzino.`:'';
}
/**
 * Cartoni rotti non ancora scartati di un ordine (F1, R7 v4, correzioni v4.1 punto 4): del pronto in corso e delle uscite
 * già partite, dalla prima registrazione di ogni uscita (quella che lot.scrap con brokenOf aggiorna). decide = «da decidere».
 */
export type OpenBroken={n:number;lotId:string;quantity:number;decide:boolean};
export function openBroken(o:Order):OpenBroken[]{
 const out:OpenBroken[]=[];const seen=new Set<number>();
 for(const p of [...(o.documents??[]).map(d=>d.prepared),...(o.status==='prepared'?[o.prepared]:[])]){
  if(!p||seen.has(p.n))continue;
  seen.add(p.n);
  for(const b of p.broken??[])if(!b.scrapped)out.push({n:p.n,lotId:b.lotId,quantity:b.quantity,decide:b.decide===true});
 }
 return out;
}
/**
 * «Annulla pronto» dopo una conferma che ha cambiato l'ordine (revisione del reparto 17/12, difetto 2): cosa torna com'era
 * e cosa no. Si toglie quello che la conferma aveva aggiunto; si riprende quello che aveva tolto, solo da merce libera,
 * valida e non bloccata (mai da altri ordini): la parte che nel frattempo è andata ad altri torna «da produrre» (D2b).
 * I cartoni rotti già scartati non tornano. Puro: lo usano order.unprepare e la finestra (che lo dice prima).
 */
export type ConfirmUndoPlan={lines:{lotId:string;quantity:number}[];toProduce:{productId:string;quantity:number}[];lost:{lotId:string;productId:string;quantity:number}[];scrapped:{lotId:string;quantity:number}[]};
export function confirmUndoPlan(state:Pick<State,'lots'|'orders'>,order:Order,today:string):ConfirmUndoPlan{
 const p=order.status==='prepared'?order.prepared:undefined;
 const out:ConfirmUndoPlan={lines:[],toProduce:[],lost:[],scrapped:(p?.broken??[]).filter(b=>b.scrapped).map(b=>({lotId:b.lotId,quantity:b.quantity}))};
 if(!p?.undo)return out;
 const lots=new Map(state.lots.map(l=>[l.id,l]));const held=reservationIndex(state as State);
 const short=new Map<string,number>();
 for(const u of p.undo.lines.filter(x=>x.quantity<0)){
  const line=order.lines.find(l=>l.lotId===u.lotId);const lot=lots.get(u.lotId);
  const r=Math.min(-u.quantity,line?line.quantity-line.shipped:0);if(r>0)out.lines.push({lotId:u.lotId,quantity:-r});
  if(lot&&r<-u.quantity)short.set(lot.productId,(short.get(lot.productId)??0)+(-u.quantity-r));
 }
 for(const u of p.undo.lines.filter(x=>x.quantity>0)){
  const lot=lots.get(u.lotId);if(!lot)continue;
  const s=short.get(lot.productId)??0;const cut=Math.min(s,u.quantity);short.set(lot.productId,s-cut);const want=u.quantity-cut;if(!want)continue;
  const free=lot.returnRef||(lot.expiry&&lot.expiry<today)?0:Math.max(0,lot.quantity-lot.blocked-(held.get(lot.id)??0));
  const take=Math.min(want,free);if(take)out.lines.push({lotId:lot.id,quantity:take});
  if(want>take){out.lost.push({lotId:lot.id,productId:lot.productId,quantity:want-take});out.toProduce.push({productId:lot.productId,quantity:want-take});}
 }
 for(const t of p.undo.toProduce??[])out.toProduce.push({...t});
 return out;
}
/** Testo semplice del piano, per la finestra di «Annulla pronto» e per lo storico. */
export function confirmUndoText(plan:ConfirmUndoPlan,lots:Pick<Lot,'id'|'code'>[]):string[]{
 const code=(id:string)=>lots.find(l=>l.id===id)?.code??'(archiviato)';const out:string[]=[];
 if(plan.lines.length||plan.toProduce.length)out.push('L’ordine torna com’era prima della conferma del carico (lotti, cartoni e parte da produrre).');
 for(const l of plan.lost)out.push(`${l.quantity} cartoni del lotto ${code(l.lotId)} sono già andati ad altri ordini: non si riprendono, tornano «da produrre».`);
 for(const b of plan.scrapped)out.push(`Il cartone rotto del lotto ${code(b.lotId)} (${b.quantity}) è già scartato: non torna nell’ordine e nella nuova conferma non va segnato di nuovo.`);
 return out;
}
/**
 * One pass over open orders: reserved (= requested − shipped) per lot. Più i cartoni rotti decisi e non ancora scartati
 * (collaudo F1, difetto 1): la conferma li ha tolti dalla riga, ma restano nel lotto fuori dalla merce libera finché
 * lo scarto con brokenOf non li toglie, così nessun evento dopo li dà a un altro ordine. Quelli «da decidere» stanno
 * ancora nella riga dell'ordine e non si contano due volte.
 */
export function reservationIndex(state:State):Map<string,number>{
 const index=new Map<string,number>();
 for(const order of state.orders){
  if(activeOrder(order))for(const line of order.lines){const open=line.quantity-line.shipped;if(open)index.set(line.lotId,(index.get(line.lotId)??0)+open);}
  if(order.prepared?.broken||order.documents?.some(d=>d.prepared?.broken))for(const b of openBroken(order))if(!b.decide)index.set(b.lotId,(index.get(b.lotId)??0)+b.quantity);
 }
 return index;
}
/**
 * Lotto diverso nella conferma del carico (F1): chi perde merce e quanta. Per ogni lotto preso si toglie solo quello che
 * manca alla merce libera (come swapLot), prima dagli ordini non pronti e poi da quelli pronti, ognuno dalla data più
 * lontana (senza data per ultimi), mai dall'ordine che si conferma. La stessa sequenza la esegue order.prepare: quello che
 * la pagina mostra è quello che succede. Le richieste non valide si saltano (le rifiuta order.prepare).
 */
export type SwapTake={orderId:string;lotId:string;quantity:number;ready:boolean};
export function swapTakes(state:State,orderId:string,swaps:readonly {fromLotId:string;toLotId:string;quantity:number}[]):SwapTake[]{
 const index=reservationIndex(state);const left=new Map<string,number>();
 for(const o of state.orders)if(activeOrder(o))for(const l of o.lines){const r=l.quantity-l.shipped;if(r>0)left.set(`${o.id}|${l.lotId}`,(left.get(`${o.id}|${l.lotId}`)??0)+r);}
 const far=(a:{o:Order;i:number},b:{o:Order;i:number})=>a.o.date&&b.o.date?b.o.date.localeCompare(a.o.date)||b.i-a.i:a.o.date?-1:b.o.date?1:b.i-a.i;
 const holders=state.orders.map((o,i)=>({o,i})).filter(x=>x.o.id!==orderId&&activeOrder(x.o));
 const queue=[...holders.filter(x=>x.o.status!=='prepared').sort(far),...holders.filter(x=>x.o.status==='prepared').sort(far)];
 const takes:SwapTake[]=[];
 for(const sw of Array.isArray(swaps)?swaps:[]){
  const to=sw&&state.lots.find(l=>l.id===sw.toLotId);const q=sw?.quantity;
  if(!to||typeof q!=='number'||!Number.isSafeInteger(q)||q<=0||sw.fromLotId===sw.toLotId)continue;
  let need=q-Math.max(0,to.quantity-to.blocked-(index.get(to.id)??0));
  for(const {o} of queue){
   if(need<=0)break;const key=`${o.id}|${to.id}`;const has=left.get(key)??0;if(!has)continue;
   const take=Math.min(need,has);left.set(key,has-take);need-=take;index.set(to.id,(index.get(to.id)??0)-take);
   const t=takes.find(x=>x.orderId===o.id&&x.lotId===to.id);if(t)t.quantity+=take;else takes.push({orderId:o.id,lotId:to.id,quantity:take,ready:o.status==='prepared'});
  }
  index.set(to.id,(index.get(to.id)??0)+q);index.set(sw.fromLotId,(index.get(sw.fromLotId)??0)-q);
 }
 return takes;
}
/** Ordini che perdono merce con il lotto diverso (anteprima della conferma e controllo di accept). */
export function swapLosers(state:State,orderId:string,swaps:readonly {fromLotId:string;toLotId:string;quantity:number}[]):{orderId:string;customer:string;quantity:number;ready:boolean}[]{
 const out:{orderId:string;customer:string;quantity:number;ready:boolean}[]=[];
 for(const t of swapTakes(state,orderId,swaps)){
  const row=out.find(x=>x.orderId===t.orderId);
  if(row)row.quantity+=t.quantity;else out.push({orderId:t.orderId,customer:state.orders.find(o=>o.id===t.orderId)!.customer,quantity:t.quantity,ready:t.ready});
 }
 return out;
}
export function reservedForLot(state:State,lotId:string,index?:Map<string,number>):number{return (index??reservationIndex(state)).get(lotId)??0;}
function lotAvailable(lot:Lot,reserved:number,today:string){return lot.expiry&&lot.expiry<today?0:lot.quantity-lot.blocked-reserved;}
/**
 * FEFO (first expired, first out — decisione di Teo, 16/11/2026): the quantity of a product is taken from
 * the lots that expire first, across several lots if needed; expired, blocked and reserved goods are never used.
 * Lots without an expiry (packaging) come last. `missing` > 0 when the free stock is not enough.
 */
/**
 * Lotti assegnati in ordine di scadenza (FEFO). minExpiry (data consigliata dell'ordine, decisione di Teo del
 * 02/12/2026): solo lotti che scadono quel giorno o dopo (o senza scadenza); excludedByDate dice quante unità
 * disponibili restano fuori perché scadono prima. Senza data, come sempre: i lotti validi oggi.
 */
export function allocateFefo(state:State,productId:string,quantity:number,today=todayRome(),index=reservationIndex(state),minExpiry?:string){
 // Giro 2 e 3: un reso in quarantena (returnRef) non si prenota mai, nemmeno se qualcosa risultasse libero.
 const all=state.lots.filter(l=>l.productId===productId&&!l.returnRef).map(l=>({lot:l,free:Math.max(0,lotAvailable(l,index.get(l.id)??0,today))})).filter(x=>x.free>0);
 const early=(l:Lot)=>Boolean(minExpiry&&l.expiry&&l.expiry<minExpiry);
 const excludedByDate=all.filter(x=>early(x.lot)).reduce((t,x)=>t+x.free,0);
 const lots=all.filter(x=>!early(x.lot))
  .sort((a,b)=>(a.lot.expiry||'9999-12-31').localeCompare(b.lot.expiry||'9999-12-31')||a.lot.code.localeCompare(b.lot.code)||a.lot.area.localeCompare(b.lot.area));
 const lines:{lotId:string;quantity:number}[]=[];let left=quantity;
 for(const {lot,free} of lots){if(left<=0)break;const take=Math.min(free,left);lines.push({lotId:lot.id,quantity:take});left-=take;}
 return {lines,available:lots.reduce((t,x)=>t+x.free,0),missing:Math.max(0,left),excludedByDate};
}
export function availableForLot(state:State,lotId:string,today=todayRome(),index?:Map<string,number>):number{
 const lot=state.lots.find(row=>row.id===lotId);if(!lot)return 0;
 return lotAvailable(lot,reservedForLot(state,lotId,index),today);
}
export type Totals={present:number;blocked:number;reserved:number;available:number;expired:number};
const emptyTotals=():Totals=>({present:0,blocked:0,reserved:0,available:0,expired:0});
/** Per-lot and per-product balances computed once, for screens that list many rows. */
export function stockIndex(state:State,today=todayRome()){
 const reservations=reservationIndex(state);const lots=new Map<string,{reserved:number;available:number;expired:boolean}>();const products=new Map<string,Totals>();
 for(const lot of state.lots){
  const reserved=reservations.get(lot.id)??0;const expired=Boolean(lot.expiry&&lot.expiry<today);const available=lotAvailable(lot,reserved,today);
  lots.set(lot.id,{reserved,available,expired});
  const t=products.get(lot.productId)??emptyTotals();t.present+=lot.quantity;t.blocked+=lot.blocked;t.reserved+=reserved;t.available+=available;if(expired)t.expired+=lot.quantity;products.set(lot.productId,t);
 }
 return {lots,products,totals:(productId:string)=>products.get(productId)??emptyTotals(),lot:(lotId:string)=>lots.get(lotId)??{reserved:0,available:0,expired:false}};
}
export function productTotals(state:State,productId:string,today=todayRome(),index?:Map<string,number>):Totals{
 const reservations=index??reservationIndex(state);const t=emptyTotals();
 for(const lot of state.lots){if(lot.productId!==productId)continue;const reserved=reservations.get(lot.id)??0;t.present+=lot.quantity;t.blocked+=lot.blocked;t.reserved+=reserved;t.available+=lotAvailable(lot,reserved,today);if(lot.expiry&&lot.expiry<today)t.expired+=lot.quantity;}
 return t;
}
/** Lots whose expiry falls within the next `days` calendar days in Europe/Rome, or already passed. */
export function expiringLots(state:State,today=todayRome(),days=7):Lot[]{
 const limit=addDays(today,days);return state.lots.filter(lot=>lot.quantity>0&&lot.expiry&&lot.expiry<=limit);
}
export function activeSession(state:State){return state.sessions.find(row=>row.status==='active');}
export function knownAreas(state:State):string[]{
 const areas:string[]=[];for(const name of [...(state.areas??[]),...state.lots.map(lot=>lot.area)])if(!areas.some(a=>a.toLocaleLowerCase('it')===name.toLocaleLowerCase('it')))areas.push(name);return areas;
}
function ensureArea(state:State,area:string):string{
 const known=knownAreas(state);const existing=known.find(name=>name.toLocaleLowerCase('it')===area.toLocaleLowerCase('it'));
 if(existing)return existing;if(known.length>=3)fail('Sono previste al massimo 3 aree. Scegli una delle aree già presenti.');state.areas=[...known,area];return area;
}
/**
 * Brings a stored workspace to the current shape without changing balances:
 * remembers areas and products already used, so archiving old rows never relaxes
 * the 3-area limit or the structural lock on referenced products. Idempotent.
 */
/** Lotti a cui un ordine si riferisce: righe, pronto in corso e copie del pronto delle uscite (F3, revisione del 07/12/2026). */
export function orderLotIds(order:Order):string[]{
 const ids=new Set(order.lines.map(l=>l.lotId));
 for(const p of [order.prepared,...(order.documents??[]).map(d=>d.prepared)])if(p&&Array.isArray(p.lines))for(const l of p.lines)if(typeof l?.lotId==='string')ids.add(l.lotId);
 return [...ids];
}
const NOTE_MAX=300;
/**
 * Ordine chiuso come partito con una parte «da produrre» (dal programma di prima, f11112b, dopo la pubblicazione del
 * «da produrre»): la parte mancante non partirà più con quell'ordine. Diventa un residuo annullato, scritto nel motivo,
 * invece di rendere non valido l'intero archivio. I saldi non cambiano: il «da produrre» non è mai prenotato.
 * Vale per lo stato operativo (upgradeState) e per gli ordini che tornano dall'archivio (rehydrate, A56-2). Un «da produrre»
 * malformato resta com'è: lo rifiuta validateState con il suo messaggio (A56-3), non un errore del programma. Idempotente.
 */
export function closeLegacyToProduce(products:Pick<Product,'id'|'code'|'unit'>[],order:Order):void{
 const list=order.toProduce as unknown;
 if(order.status!=='dispatched'||!Array.isArray(list)||!list.every(x=>x&&typeof x==='object'&&typeof x.productId==='string'&&Number.isSafeInteger(x.quantity)))return;
 if(!orderToProduceTotal(order))return;
 const note=`Da produrre annullato al caricamento (ordine chiuso dal programma di prima): ${orderToProduceText(products,order)}`;
 const full=order.cancelNote?`${order.cancelNote} · ${note}`:note;
 order.cancelNote=full.length>NOTE_MAX?`${safeSlice(full,NOTE_MAX-1)}…`:full;
 delete order.toProduce;
}
export function upgradeState(input:State):State{
 const state=structuredClone(input);
 if(Array.isArray(state.orders)&&Array.isArray(state.products))for(const order of state.orders)if(order&&typeof order==='object')closeLegacyToProduce(state.products,order);
 // A56-1: il «da produrre» non accende inUse; quelli già accesi restano (nessuna pulizia all'indietro).
 const used=new Set([...state.lots.map(l=>l.productId),...state.sessions.map(s=>s.productId)]);
 for(const product of state.products)if(used.has(product.id))product.inUse=true;
 if(state.lots.length||state.areas)state.areas=knownAreas(state);
 for(const session of state.sessions){session.line??=PRODUCTION_LINE;session.source??='manual';}
 // Giro 4 (lunga 28): dopo un ritorno a main, un'entrata o un «Blocco 0» fatti lì su un record di reso lasciano una parte
 // libera nel record. Torna su un record buono dello stesso lotto e area (stessa giacenza del lotto): il reso resta bloccato.
 if(Array.isArray(state.lots)&&state.lots.some(l=>l?.returnRef&&l.quantity>l.blocked)){
  const reserved=reservationIndex(state);
  for(const lot of [...state.lots]){
   if(!lot.returnRef)continue;const extra=lot.quantity-lot.blocked-(reserved.get(lot.id)??0);if(extra<=0)continue;
   let good=state.lots.find(x=>x.productId===lot.productId&&x.code===lot.code&&x.expiry===lot.expiry&&x.area===lot.area&&!x.returnRef);
   if(!good){good={id:`${lot.id}-buono`,productId:lot.productId,code:lot.code,expiry:lot.expiry,area:lot.area,quantity:0,blocked:0};state.lots.push(good);}
   lot.quantity-=extra;good.quantity+=extra;
  }
 }
 return state;
}
/** «Da chiarire» (F1): niente documento in TeamSystem finché il carico non è confermato. */
const tsUnclearText=(o:Order)=>`L’ordine di ${o.customer} è da chiarire: conferma prima il carico.`;
/** Foglio superato da un rilascio dopo la stampa (R6): la conferma non si salva, il foglio si ristampa. */
export const CLOSE_REST_DECIDE_TEXT='«Il cliente non vuole il resto» con un cartone rotto «da decidere»: prima scegli se il cliente vuole dopo il cartone rotto (Sì o No), poi chiudi il resto.';
export const SHEET_REPRINT_TEXT='Il foglio è vecchio: l’ordine è cambiato dopo la stampa. Ristampa il foglio e fallo ricontrollare.';
/** Correzione giro 1 (osservatore): la conferma del carico nasce solo dal foglio stampato e firmato (passi 3-5 di Teo). */
/** Documenti al massimo in un passaggio a TeamSystem (ts.send). */
export const TS_SEND_MAX=50;
export const TS_SEND_MAX_TEXT='Al massimo 50 documenti per volta nel file per TeamSystem: togli la spunta da una parte delle bozze e passa il resto con un secondo file.';
export const SHEET_MISSING_TEXT='Scrivi il codice del foglio (4 caratteri, in alto sul foglio stampato): il carico si conferma solo dal foglio firmato dal magazziniere. Se il foglio non c’è, stampalo e fallo compilare.';
/** Campi della conferma del carico (F1) letti dall'azione: elenchi vuoti se assenti, forma controllata, codice in maiuscolo. */
function prepareInput(action:Extract<Action,{type:'order.prepare'}>){
 const list=<T>(value:unknown,name:string):T[]=>{
  if(value===undefined||value===null)return [];
  if(!Array.isArray(value)||value.length>50||value.some(x=>!x||typeof x!=='object'))fail(`${name}: elenco non valido.`);
  return value as T[];
 };
 const swaps=list<PrepareSwap>(action.swaps,'Lotto diverso');const extra=list<PrepareExtra>(action.extra,'Cartoni in più');const broken=list<PrepareBroken>(action.broken,'Cartoni rotti');
 for(const x of [...swaps.flatMap(w=>[w.fromLotId,w.toLotId]),...extra.map(e=>e.lotId),...broken.map(b=>b.lotId)])if(typeof x!=='string')fail('Lotto non trovato.');
 if(new Set(swaps.map(w=>`${w.fromLotId}|${w.toLotId}`)).size!==swaps.length)fail('Lotto diverso ripetuto: scrivilo una volta sola.');
 if(new Set(extra.map(e=>e.lotId)).size!==extra.length)fail('Cartoni in più: lotto ripetuto.');
 if(new Set(broken.map(b=>b.lotId)).size!==broken.length)fail('Cartoni rotti: lotto ripetuto.');
 const accept:unknown=action.accept??[];
 if(!Array.isArray(accept)||accept.length>50||accept.some(x=>typeof x!=='string'))fail('Ordini accettati non validi.');
 if(action.closeRest!==undefined&&typeof action.closeRest!=='boolean')fail('«Il cliente non vuole il resto»: valore non valido.');
 let sheet:string|undefined;
 if(action.sheet!==undefined&&action.sheet!==''){
  if(typeof action.sheet!=='string'||!/^[0-9A-Za-z]{4}$/.test(action.sheet.trim()))fail('Codice del foglio: 4 caratteri, come in alto sul foglio stampato.');
  sheet=action.sheet.trim().toUpperCase();
 }
 return {swaps,extra,broken,accept:accept as string[],closeRest:action.closeRest===true,sheet};
}
/** Forma delle pedane confermate (F4): solo la forma; i limiti (somme, numero di versioni) stanno nelle azioni. */
function checkLoads(loads:unknown,bad:(what:string)=>never):void{
 if(!Array.isArray(loads)||!loads.length||loads.length>LOADS_KEPT)bad('pedane');
 const opt=(v:unknown,max:number)=>v===undefined||(typeof v==='string'&&v.length<=max);
 let last=0;
 for(const l of loads as unknown[]){
  const x=l as Record<string,unknown>;
  if(!x||typeof x!=='object'||!Number.isSafeInteger(x.v)||(x.v as number)<=last||typeof x.at!=='string'||!Array.isArray(x.pallets)||x.pallets.length<1||x.pallets.length>99)bad('pedane');
  last=x.v as number;
  if(!opt(x.by,100)||!opt(x.sheet,8)||!opt(x.reason,300)||!opt(x.vehicleId,100)||!opt(x.driver,60))bad('pedane');
  if(x.auto!==undefined&&x.auto!==true)bad('pedane');
  if(x.epalOut!==undefined&&(!Number.isSafeInteger(x.epalOut)||(x.epalOut as number)<0||(x.epalOut as number)>999))bad('pedane');
  for(const p of x.pallets as unknown[]){
   const y=p as Record<string,unknown>;
   if(!y||typeof y!=='object'||!LOAD_PALLET_KINDS.includes(y.k as LoadPalletKind)||!Array.isArray(y.r)||y.r.length<1||y.r.length>50)bad('pedane');
   for(const r of y.r as unknown[])if(!Array.isArray(r)||r.length!==2||typeof r[0]!=='string'||!Number.isSafeInteger(r[1])||r[1]<1)bad('pedane');
  }
 }
}
/** Whole-workspace invariants. Linear in the number of rows (indexes, no nested scans). */
/** Controlli del pronto salvato. live: il pronto in corso deve coprire esattamente le righe aperte dell'ordine. */
function checkPrepared(order:Order,p:OrderPrepared,live:boolean){
 const bad=(what:string):never=>fail(`Archivio non valido: pronto di un ordine (${what}).`);
 if(!p||typeof p!=='object'||!Number.isSafeInteger(p.n)||p.n<1||typeof p.at!=='string'||!Array.isArray(p.lines))bad('forma');
 if(live&&order.status!=='prepared')bad('stato');
 const ids=new Set<string>();
 for(const l of p.lines){
  if(!l||typeof l.lotId!=='string'||ids.has(l.lotId))bad('righe');ids.add(l.lotId);
  if(!Number.isSafeInteger(l.quantity)||!Number.isSafeInteger(l.open)||l.quantity<0||l.open<1||l.quantity>l.open)bad('quantità');
  if(l.quantity<l.open&&!PREPARED_REASONS.includes(l.reason as PreparedReason))bad('motivo');
  if(l.reason!==undefined&&!PREPARED_REASONS.includes(l.reason))bad('motivo');
  if(l.note!==undefined&&(typeof l.note!=='string'||l.note.length>300))bad('nota');
  if(l.altLot!==undefined&&l.altLot!==true)bad('lotto preso');
 }
 if(!p.lines.some(l=>l.quantity>0))bad('vuoto');
 // Conferma del carico (F1): campi facoltativi, controllati solo se ci sono.
 if(p.confirm!==undefined){const c=p.confirm as unknown as Record<string,unknown>;if(!c||typeof c!=='object'||typeof c.at!=='string'||(c.sheet!==undefined&&(typeof c.sheet!=='string'||c.sheet.length>8))||(c.after!==undefined&&c.after!==true))bad('conferma');}
 if(p.proposed!==undefined&&(!Array.isArray(p.proposed)||p.proposed.length>350||p.proposed.some(x=>!x||typeof x.lotId!=='string'||!Number.isSafeInteger(x.quantity)||x.quantity<1)))bad('righe del foglio');
 if(p.loads!==undefined)checkLoads(p.loads,bad);
 if(p.undo!==undefined){const u=p.undo as unknown as Record<string,unknown>;const rows=(v:unknown,key:string)=>Array.isArray(v)&&v.length<=350&&v.every(x=>!!x&&typeof x==='object'&&typeof (x as Record<string,unknown>)[key]==='string'&&Number.isSafeInteger((x as Record<string,unknown>).quantity)&&(x as Record<string,unknown>).quantity!==0);if(!u||typeof u!=='object'||!rows(u.lines,'lotId')||(u.toProduce!==undefined&&!rows(u.toProduce,'productId')))bad('annullamento della conferma');}
 if(p.broken!==undefined&&(!Array.isArray(p.broken)||p.broken.length>50||p.broken.some(b=>!b||typeof b.lotId!=='string'||!Number.isSafeInteger(b.quantity)||b.quantity<1||typeof b.scrapped!=='boolean'||(b.later!==undefined&&typeof b.later!=='boolean')||(b.decide!==undefined&&b.decide!==true)||(b.decide===true)===(b.later!==undefined))))bad('cartoni rotti');
 if(live){
  const open=openOrderLines(order);
  if(open.length!==p.lines.length)bad('righe aperte');
  for(const row of open){const l=p.lines.find(x=>x.lotId===row.lotId);if(!l||l.open!==row.quantity-row.shipped)bad('righe aperte');}
 }
}
/** Forma del prezzo congelato (PR G): anche per i prezzi copiati in altri elenchi (riporti, F15). */
export function checkLinePrice(value:unknown):void{
 const bad=()=>fail('Archivio non valido: prezzo di un ordine.');
 if(!value||typeof value!=='object'||Array.isArray(value))bad();
 const lp=value as LinePrice;const day=(d:unknown)=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d);
 if(typeof lp.unit!=='number')bad();
 try{price(lp.unit,'Prezzo');if(lp.vat!==undefined&&vatRateValue(lp.vat)===null)bad();}catch(e){if(e instanceof DomainError)bad();throw e;}
 if(lp.list!==undefined&&(!Number.isSafeInteger(lp.list)||lp.list<1||lp.list>8))bad();
 if(lp.discounts!==undefined&&(!Array.isArray(lp.discounts)||lp.discounts.length>5||lp.discounts.some(d=>typeof d!=='number'||!Number.isFinite(d)||d<0||d>100)))bad();
 if(lp.listDate!==undefined&&!day(lp.listDate))bad();
 if(lp.source!==undefined&&lp.source!=='manuale'&&lp.source!=='riporto')bad();
 for(const key of ['by','reason','at'] as const)if(lp[key]!==undefined&&(typeof lp[key]!=='string'||lp[key]!.length>300))bad();
 if(lp.check!==undefined&&lp.check!==true)bad();
}
/** Riporti (PR F, F15): deposito e voci degli ordini, tutti facoltativi; il prezzo con le regole di checkLinePrice. */
function checkCarryovers(state:State,productIds:Set<string>):void{
 const bad=()=>fail('Archivio non valido: riporto in attesa.');
 const day=(d:unknown)=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d);
 const str=(v:unknown,max=300)=>typeof v==='string'&&v.length>0&&v.length<=max;
 const opt=(v:unknown,max=300)=>v===undefined||(typeof v==='string'&&v.length<=max);
 const qty=(v:unknown)=>Number.isSafeInteger(v)&&(v as number)>=1&&(v as number)<=1_000_000_000;
 const price=(v:unknown)=>{if(v!==undefined)checkLinePrice(v);};
 if(state.carryovers!==undefined){
  if(!Array.isArray(state.carryovers)||state.carryovers.length>CARRYOVERS_MAX*2)bad();
  const ids=new Set<string>();
  for(const c of state.carryovers){
   if(!c||typeof c!=='object'||!str(c.id,80)||ids.has(c.id)||!str(c.customerId,80)||!productIds.has(c.productId)||!qty(c.quantity)||!str(c.fromOrderId,80)||!opt(c.fromCustomerOrderNo,80)||!day(c.fromDate)||!qty(c.times)||!str(c.at,40)||!opt(c.by,100)||!opt(c.note))bad();
   ids.add(c.id);price(c.price);
  }
 }
 for(const order of state.orders){
  if(order.carried!==undefined){
   if(!Array.isArray(order.carried)||order.carried.length>350)fail('Archivio non valido: riporti di un ordine.');
   for(const c of order.carried){if(!c||typeof c!=='object'||!str(c.carryId,80)||!str(c.fromOrderId,80)||!opt(c.fromCustomerOrderNo,80)||!day(c.fromDate)||!str(c.productId,80)||!qty(c.quantity)||!qty(c.times)||!opt(c.at,40))fail('Archivio non valido: riporti di un ordine.');price(c.price);}
  }
  if(order.carriedOut!==undefined){
   if(!Array.isArray(order.carriedOut)||order.carriedOut.length>350)fail('Archivio non valido: riporti di un ordine.');
   for(const c of order.carriedOut)if(!c||typeof c!=='object'||!str(c.carryId,80)||!str(c.productId,80)||!qty(c.quantity)||!str(c.at,40)||!opt(c.by,100))fail('Archivio non valido: riporti di un ordine.');
  }
 }
}
function checkOrderPrices(order:Order):void{
 if(order.priceDate!==undefined&&(typeof order.priceDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(order.priceDate)))fail('Archivio non valido: data del listino di un ordine.');
 if(order.prices===undefined)return;
 if(!order.prices||typeof order.prices!=='object'||Array.isArray(order.prices)||Object.keys(order.prices).length>400)fail('Archivio non valido: prezzo di un ordine.');
 for(const lp of Object.values(order.prices))checkLinePrice(lp);
}
export function validateState(state:State):void{
 if(state.labels!==undefined)cleanLabels(state.labels);
 if(state.customers!==undefined)checkCustomers(state.customers);
 // PEDANE (P1): solo la forma (tipi, codici unici); le regole stanno nelle azioni.
 {const bad=checkPalletShape(state);if(bad)fail(`Archivio non valido: ${bad}.`);}
 if(state.inventoryImports!==undefined&&(!Array.isArray(state.inventoryImports)||state.inventoryImports.length>INVENTORY_IMPORTS_KEPT))fail('Archivio non valido: elenco degli inventari caricati.');
 if(state.inventoryCovered!==undefined&&(!Array.isArray(state.inventoryCovered)||state.inventoryCovered.length>INVENTORY_COVERED_MAX))fail('Archivio non valido: lotti degli inventari caricati.');
 for(const s of state.sessions)if(s.label&&(typeof s.label!=='object'||!Array.isArray(s.label.jobs)||(s.label.zplFile!==undefined&&!ZPL_FILE.test(s.label.zplFile))||(s.label.fileMismatch!==undefined&&s.label.fileMismatch!==true)))fail('Etichetta di una lavorazione non valida.');
 if(!state||typeof state!=='object')fail('Archivio non valido.');
 for(const key of ['products','lots','orders','sessions','audit'] as const){if(!Array.isArray(state[key]))fail('Archivio non valido.');if(new Set(state[key].map(row=>row.id)).size!==state[key].length)fail('Identificativi duplicati nell’archivio.');}
 if(new Set(state.products.map(p=>p.code)).size!==state.products.length)fail('Codici articolo duplicati.');
 const codes=new Set(state.products.map(p=>p.code));const eans=new Map<string,string>();
 for(const p of state.products){if(!p.ean)continue;if(codes.has(p.ean))fail(`L’EAN ${p.ean} coincide con un codice articolo: il lettore non saprebbe quale scegliere.`);const other=eans.get(p.ean);if(other)fail(`L’EAN ${p.ean} è già usato dall’articolo ${other}: ogni EAN deve identificare un solo articolo.`);eans.set(p.ean,p.code);}
 if(state.settings){if(state.settings.autoLoad!==undefined&&typeof state.settings.autoLoad!=='boolean')fail('Impostazioni non valide.');if(state.settings.productionArea&&!knownAreas(state).includes(state.settings.productionArea))fail('Area di carico della produzione sconosciuta.');}
 for(const product of state.products){
  category(product.category);for(const field of LEGACY_FIELDS)price(product[field],`Listino ${LEGACY_PRICE_FIELDS[field]}`);
  // Listino (PR G): tutti facoltativi, così stati, archivi e backup di prima restano validi.
  if(product.priceLists!==undefined)mergePriceLists({},product.priceLists);
  vatRateValue(product.vatRate);if(product.tsUnit!==undefined)tsUnitValue(product.tsUnit);
  if(product.pricesAt!==undefined)date(product.pricesAt,'Data del listino di un articolo');
 }
 if(state.priceListUpdatedAt!==undefined)date(state.priceListUpdatedAt,'Data del listino');
 if(state.priceListToFix!==undefined){const t=state.priceListToFix;if(!t||typeof t!=='object')fail('Archivio non valido: elenco «da sistemare» del listino.');date(t.at,'Data dell’elenco «da sistemare»');priceToFixRows(t.rows);}
 if(state.sessions.filter(s=>s.status==='active').length>1)fail('Può esserci una sola lavorazione attiva.');
 if(knownAreas(state).length>3)fail('Sono previste al massimo 3 aree.');
 const productIds=new Set(state.products.map(p=>p.id));const lotIds=new Set(state.lots.map(l=>l.id));const reservations=reservationIndex(state);
 for(const lot of state.lots){if(!productIds.has(lot.productId))fail('Articolo del lotto inesistente.');number(lot.quantity,'Giacenza');number(lot.blocked,'Quantità bloccata');if((lot.returnRef!==undefined&&typeof lot.returnRef!=='string')||(lot.returnDoc!==undefined&&typeof lot.returnDoc!=='string')||(lot.returnQty!==undefined&&!Number.isSafeInteger(lot.returnQty)))fail('Archivio non valido: reso di un lotto.');if(lot.blocked+(reservations.get(lot.id)??0)>lot.quantity)fail('Giacenza insufficiente per blocchi e prenotazioni.');}
 for(const order of state.orders){
  // Campi di consegna o ritiro (ordini dal 02/12/2026): facoltativi, così gli ordini di prima restano validi.
  if(typeof order.customer!=='string'||typeof order.destination!=='string')fail('Archivio non valido: cliente o destinazione di un ordine.');
  if(order.delivery!==undefined&&order.delivery!=='noi'&&order.delivery!=='ritira')fail('Archivio non valido: consegna o ritiro di un ordine.');
  // Data consigliata facoltativa (Teo, 02/12/2026): assente oppure una data vera; mai una stringa vuota.
  if(order.date!==undefined&&(typeof order.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(order.date)))fail('Archivio non valido: data di un ordine.');
  for(const key of ['customerId','customerCode','deliveryAddress','deliveryAddressId'] as const){const v=order[key];if(v!==undefined&&(typeof v!=='string'||v.length>ORDER_ADDRESS_MAX))fail('Archivio non valido: dati del cliente di un ordine.');}
 }
 // Uscite parziali (dal 03/12/2026): il pronto c'è solo con status 'prepared' e copre tutte le righe aperte.
 for(const order of state.orders){
  if(order.cancelNote!==undefined&&(typeof order.cancelNote!=='string'||order.cancelNote.length>300))fail('Archivio non valido: motivo dell’annullamento di un ordine.');
  if(order.unclear!==undefined){const u=order.unclear as unknown as Record<string,unknown>;if(!u||typeof u!=='object'||typeof u.at!=='string'||typeof u.note!=='string'||u.note.length>300||(u.row!==undefined&&(!Number.isSafeInteger(u.row)||(u.row as number)<1||(u.row as number)>999)))fail('Archivio non valido: «da chiarire» di un ordine.');}
  if(order.prepared!==undefined)checkPrepared(order,order.prepared,true);
  if(order.prices!==undefined||order.priceDate!==undefined)checkOrderPrices(order);
  for(const d of order.documents??[]){if(d.n!==undefined&&(!Number.isSafeInteger(d.n)||d.n<1))fail('Archivio non valido: numero di uscita.');if(d.autoNote!==undefined&&d.autoNote!==true)fail('Archivio non valido: nota della partenza.');if(d.prepared!==undefined)checkPrepared(order,d.prepared,false);}
 }
 // Passo 2 (dal 06/12/2026): «da produrre», scelta «aspetta tutto» e registro, tutti facoltativi.
 for(const order of state.orders){
  if(order.toProduce!==undefined){
   if(!Array.isArray(order.toProduce)||order.toProduce.length>350)fail('Archivio non valido: «da produrre» di un ordine.');
   const seen=new Set<string>();
   for(const x of order.toProduce){if(!x||typeof x.productId!=='string'||!productIds.has(x.productId)||seen.has(x.productId)||(x.code!==undefined&&typeof x.code!=='string')||(x.unit!==undefined&&typeof x.unit!=='string'))fail('Archivio non valido: articolo «da produrre» di un ordine.');seen.add(x.productId);number(x.quantity,'Quantità da produrre',1);}
  }
  if(order.status==='dispatched'&&orderToProduceTotal(order))fail('Archivio non valido: ordine chiuso con una parte da produrre.');
  if(order.waitAll!==undefined&&typeof order.waitAll!=='boolean')fail('Archivio non valido: scelta «aspetta tutto» di un ordine.');
  if(order.log!==undefined){
   if(!Array.isArray(order.log)||order.log.length>ORDER_LOG_MAX)fail('Archivio non valido: registro di un ordine.');
   for(const e of order.log)if(!e||typeof e.at!=='string'||typeof e.lotId!=='string'||!Number.isSafeInteger(e.delta)||e.delta===0||typeof e.cause!=='string'||e.cause.length>60||(e.productId!==undefined&&typeof e.productId!=='string')||(e.lotCode!==undefined&&(typeof e.lotCode!=='string'||e.lotCode.length>80))||(e.choicePending!==undefined&&e.choicePending!==true)||(e.own!==undefined&&e.own!==true))fail('Archivio non valido: voce del registro di un ordine.');
  }
 }
 checkCarichiData(state);
 if(state.carryovers!==undefined||state.orders.some(o=>o.carried!==undefined||o.carriedOut!==undefined))checkCarryovers(state,productIds);
 for(const order of state.orders)for(const line of order.lines){if(!lotIds.has(line.lotId))fail('Lotto ordine inesistente.');number(line.quantity,'Quantità richiesta',1);number(line.shipped,'Quantità spedita');if(line.shipped>line.quantity)fail('La quantità spedita supera quella richiesta.');}
 for(const session of state.sessions){number(session.cartons,'Cartoni');if(session.scrapCartons!==undefined&&(number(session.scrapCartons,'Scarti')>session.cartons))fail('Gli scarti superano i cartoni letti.');}
}
export type ProductionRun={id:string;productId:string;productCode:string;productName:string;lotCode:string;ident?:string;identChanges?:number;unit:string;unitsPerBox:number;operator:string;startedAt:string;closedAt?:string;status:'active'|'closed';cartons:number;scrapCartons:number;source:Session['source'];closedBy?:Session['closedBy'];runOfProduct:number;runsOfProduct:number;toVerify:boolean};
export type ProductionDayProduct={productId:string;productCode:string;productName:string;unit:string;unitsPerBox:number;runs:number;confirmedCartons:number;activeCartons:number;scrapCartons:number;firstStart:string;lastEnd?:string;lots:string[]};
/**
 * Production sheet of one Europe/Rome day: every session in chronological order of start
 * (the flow of the day), the repetitions of the same article (run 1 of 2…), and totals per
 * article and for the day. Confirmed = closed sessions; the open one is shown apart.
 */
export function productionDay(sessions:Session[],day:string){
 const runs=sessions.filter(s=>s.day===day).sort((a,b)=>a.startedAt.localeCompare(b.startedAt)||a.id.localeCompare(b.id));
 const count=new Map<string,number>();for(const s of runs)count.set(s.productId,(count.get(s.productId)??0)+1);
 const seen=new Map<string,number>();
 const flow:ProductionRun[]=runs.map(s=>{const n=(seen.get(s.productId)??0)+1;seen.set(s.productId,n);return {id:s.id,productId:s.productId,productCode:s.productCode,productName:s.productName,lotCode:s.lotCode,...(s.ident?{ident:s.ident}:{}),...(s.identChanges?.length?{identChanges:s.identChanges.length}:{}),unit:s.unit??'',unitsPerBox:s.unitsPerBox,operator:s.operator,startedAt:s.startedAt,...(s.closedAt?{closedAt:s.closedAt}:{}),status:s.status,cartons:s.cartons,scrapCartons:s.scrapCartons??0,source:s.source,...(s.closedBy?{closedBy:s.closedBy}:{}),runOfProduct:n,runsOfProduct:count.get(s.productId)!,toVerify:s.closedBy==='manual-override'||(s.device?.anomalies.length??0)>0};});
 const products=new Map<string,ProductionDayProduct>();
 for(const r of flow){
  const p=products.get(r.productId)??{productId:r.productId,productCode:r.productCode,productName:r.productName,unit:r.unit,unitsPerBox:r.unitsPerBox,runs:0,confirmedCartons:0,activeCartons:0,scrapCartons:0,firstStart:r.startedAt,lots:[]};
  p.runs++;if(r.status==='closed')p.confirmedCartons+=r.cartons;else p.activeCartons+=r.cartons;p.scrapCartons+=r.scrapCartons;
  if(r.closedAt&&(!p.lastEnd||r.closedAt>p.lastEnd))p.lastEnd=r.closedAt;if(!p.lots.includes(r.lotCode))p.lots.push(r.lotCode);
  products.set(r.productId,p);
 }
 const byProduct=[...products.values()].sort((a,b)=>b.confirmedCartons-a.confirmedCartons||a.productCode.localeCompare(b.productCode));
 return {day,flow,byProduct,totals:{runs:flow.length,products:byProduct.length,repeated:byProduct.filter(p=>p.runs>1).length,confirmedCartons:byProduct.reduce((n,p)=>n+p.confirmedCartons,0),activeCartons:byProduct.reduce((n,p)=>n+p.activeCartons,0),scrapCartons:byProduct.reduce((n,p)=>n+p.scrapCartons,0)}};
}
export type ProductionRow={day:string;productId:string;productCode:string;productName:string;lotCode:string;unit:string;unitsPerBox:number;sessions:number;confirmedCartons:number;activeCartons:number;scrapCartons:number;deviceSessions:number;toVerify:number};
/**
 * Daily production by day/article/lot. The day is the Europe/Rome start day of each
 * session. Confirmed = closed sessions; active = session still open (not final).
 * Cartons are never summed across different articles into one figure.
 */
export function productionSummary(sessions:Session[],from?:string,to?:string):ProductionRow[]{
 const rows=new Map<string,ProductionRow>();
 for(const s of sessions){
  if((from&&s.day<from)||(to&&s.day>to))continue;
  const key=[s.day,s.productId,s.lotCode].join('\u0000');
  const row=rows.get(key)??{day:s.day,productId:s.productId,productCode:s.productCode,productName:s.productName,lotCode:s.lotCode,unit:s.unit??'',unitsPerBox:s.unitsPerBox,sessions:0,confirmedCartons:0,activeCartons:0,scrapCartons:0,deviceSessions:0,toVerify:0};
  row.sessions++;if(s.status==='closed')row.confirmedCartons+=s.cartons;else row.activeCartons+=s.cartons;row.scrapCartons+=s.scrapCartons??0;if(s.source==='device')row.deviceSessions++;
  // Manual close of a bridge-counted session, or bridge anomalies: the figure needs a check.
  if(s.closedBy==='manual-override'||(s.device?.anomalies.length??0)>0)row.toVerify++;
  rows.set(key,row);
 }
 return [...rows.values()].sort((a,b)=>b.day.localeCompare(a.day)||a.productCode.localeCompare(b.productCode)||a.lotCode.localeCompare(b.lotCode));
}
function optionalText(value:unknown,name:string,max=300):string{
 if(value===undefined||value===null||value==='')return '';
 if(typeof value!=='string'||value.trim().length>max)fail(`${name}: massimo ${max} caratteri.`);
 return (value as string).trim();
}
/** Partita IVA italiana: 11 cifre con la cifra di controllo (mai tutte zero). */
export function vatNumberValid(value:string):boolean{
 if(!/^\d{11}$/.test(value)||/^0{11}$/.test(value))return false;
 let sum=0;for(let i=0;i<10;i++){let d=Number(value[i]);if(i%2===1){d*=2;if(d>9)d-=9;}sum+=d;}
 return (10-sum%10)%10===Number(value[10]);
}
const CF_ODD:Record<string,number>={'0':1,'1':0,'2':5,'3':7,'4':9,'5':13,'6':15,'7':17,'8':19,'9':21,A:1,B:0,C:5,D:7,E:9,F:13,G:15,H:17,I:19,J:21,K:2,L:4,M:18,N:20,O:11,P:3,Q:6,R:8,S:12,T:14,U:16,V:10,W:22,X:25,Y:24,Z:23};
const CF_SHAPE=/^[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/;
/** Carattere di controllo di un codice fiscale di persona (i primi 15 caratteri). */
export function taxCodeCheckChar(first15:string):string{
 let sum=0;for(let i=0;i<15;i++){const c=first15[i];sum+=i%2===0?CF_ODD[c]:(/\d/.test(c)?Number(c):c.charCodeAt(0)-65);}
 return String.fromCharCode(65+sum%26);
}
/** Codice fiscale: 16 caratteri di persona (anche ditta individuale) con il carattere di controllo, oppure 11 cifre come la partita IVA. */
export function taxCodeValid(value:string):boolean{
 if(/^\d{11}$/.test(value))return vatNumberValid(value);
 return CF_SHAPE.test(value)&&taxCodeCheckChar(value.slice(0,15))===value[15];
}
/** P.IVA scritta con spazi, punti o il prefisso IT: solo le 11 cifre. */
export function normalizeVatNumber(value:string):string{return value.replace(/[\s.\-]/g,'').replace(/^IT/i,'');}
export function normalizeTaxCode(value:string):string{return value.replace(/\s/g,'').toUpperCase();}
const CUSTOMER_CODE=/^[A-Z0-9][A-Z0-9.\-]{0,19}$/;
/**
 * Sigle delle province e delle città metropolitane italiane (ISTAT e Agenzia delle Entrate), più EE per l'estero.
 * Comprende le sigle sarde: SU (Sud Sardegna) e quelle storiche ancora usate negli indirizzi e nei gestionali
 * (CI, OG, OT, VS). Ogni altro valore nella provincia è un errore, nella scheda e nell'import.
 */
export const PROVINCE_CODES:ReadonlySet<string>=new Set(('AG AL AN AO AP AQ AR AT AV BA BG BI BL BN BO BR BS BT BZ CA CB CE CH CL CN CO CR CS CT CZ EN FC FE FG FI FM FR GE GO GR IM IS KR LC LE LI LO LT LU MB MC ME MI MN MO MS MT NA NO NU OR PA PC PD PE PG PI PN PO PR PT PU PV PZ RA RC RE RG RI RM RN RO SA SI SO SP SR SS SU SV TA TE TN TO TP TR TS TV UD VA VB VC VE VI VR VT VV CI OG OT VS EE').split(' '));
/** Indirizzo uguale per la deduplica: maiuscole, spazi e punteggiatura finale non contano. */
const sameAddress=(a:string)=>a.toLocaleLowerCase('it').replace(/\s+/g,' ').replace(/[.,;\s]+$/,'').trim();
/** Sconti % del cliente (G2): da 1 a 3 numeri maggiori di 0 e fino a 100, al massimo 2 decimali; vuoto = nessuno. */
function customerDiscounts(value:unknown):number[]|undefined{
 if(value===undefined||value===null)return undefined;
 if(!Array.isArray(value)||value.length>CUSTOMER_DISCOUNTS_MAX||value.some(d=>typeof d!=='number'||!Number.isFinite(d)||d<=0||d>100||Math.abs(d*100-Math.round(d*100))>1e-6))fail(`Sconti del cliente: fino a ${CUSTOMER_DISCOUNTS_MAX} percentuali maggiori di 0 e fino a 100, al massimo 2 decimali.`);
 const list=value as number[];return list.length?list.map(d=>Math.round(d*100)/100):undefined;
}
/**
 * Un solo controllo per la scheda, l'import e la validazione dello stato. Campi facoltativi vuoti = assenti.
 * P.IVA e codice fiscale possono mancare tutti e due (un cliente aggiunto al volo): l'anteprima lo segnala.
 */
export function normalizeCustomer(input:CustomerInput):Omit<Customer,'id'|'active'|'addresses'>&{addresses:{id?:string;label?:string;address:string}[]}{
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Dati del cliente mancanti o non validi.');
 const code=text(input.code,'Codice cliente',20).toUpperCase();
 if(!CUSTOMER_CODE.test(code))fail('Codice cliente: il codice di TeamSystem, lettere e cifre (anche . e -), al massimo 20 caratteri. Il numero dopo la barra va nel codice secondario.');
 const secondaryCode=optionalText(input.secondaryCode,'Codice secondario',20);
 if(secondaryCode&&!/^[A-Za-z0-9.\-]+$/.test(secondaryCode))fail('Codice secondario: lettere e cifre, al massimo 20 caratteri.');
 const name=text(input.name,'Ragione sociale',120);
 const vatNumber=normalizeVatNumber(optionalText(input.vatNumber,'Partita IVA',20));
 if(vatNumber&&!vatNumberValid(vatNumber))fail(`Partita IVA ${vatNumber}: servono 11 cifre con la cifra di controllo giusta. Controlla il numero.`);
 const taxCode=normalizeTaxCode(optionalText(input.taxCode,'Codice fiscale',20));
 if(taxCode&&!taxCodeValid(taxCode))fail(`Codice fiscale ${taxCode}: servono 16 caratteri con il carattere di controllo giusto, oppure 11 cifre come la partita IVA.`);
 const legalAddress=optionalText(input.legalAddress,'Indirizzo della sede legale',160);
 const legalCap=optionalText(input.legalCap,'CAP',10);if(legalCap&&(!/^\d{5}$/.test(legalCap)||legalCap==='00000'))fail(`CAP ${legalCap}: servono 5 cifre${legalCap==='00000'?' (00000 non è un CAP)':''}.`);
 const legalCity=optionalText(input.legalCity,'Comune',80);
 const legalProvince=optionalText(input.legalProvince,'Provincia',5).toUpperCase();if(legalProvince&&!PROVINCE_CODES.has(legalProvince))fail(`Provincia ${legalProvince}: non è una sigla di provincia italiana. Scrivi la sigla di 2 lettere (es. RM), oppure EE per l'estero.`);
 const delivery=input.delivery===undefined||input.delivery===''?undefined:input.delivery;
 if(delivery!==undefined&&delivery!=='noi'&&delivery!=='ritira')fail('Consegna: «noi» (la consegniamo noi) oppure «ritira» (ritira il cliente).');
 const note=optionalText(input.note,'Note',300);
 // Carichi (dal 11/12/2026): telefono, email, GDO, vita residua minima e orario di consegna, solo se presenti.
 const contacts=customerCarichiFields(input);
 const raw=input.addresses??[];
 if(!Array.isArray(raw))fail('Indirizzi di consegna non validi.');
 if(raw.length>CUSTOMER_ADDRESSES_MAX)fail(`Al massimo ${CUSTOMER_ADDRESSES_MAX} indirizzi di consegna per cliente.`);
 const seen=new Set<string>();
 const addresses=raw.map((a,i)=>{
  if(!a||typeof a!=='object')fail('Indirizzi di consegna non validi.');
  if(typeof a.address!=='string'||!a.address.trim())fail(`Indirizzo di consegna ${i+1}: manca l'indirizzo. Scrivilo oppure togli la riga.`);
  const address=text(a.address,`Indirizzo di consegna ${i+1}`,200);const label=optionalText(a.label,`Nome dell'indirizzo ${i+1}`,60);
  const key=sameAddress(address);if(seen.has(key))fail(`L'indirizzo di consegna «${address}» è scritto due volte.`);seen.add(key);
  if(a.id!==undefined&&(typeof a.id!=='string'||!a.id||a.id.length>80))fail('Indirizzi di consegna non validi.');
  return {...(a.id?{id:a.id}:{}),...(label?{label}:{}),address};
 });
 const discounts=customerDiscounts(input.discounts);
 // Listino (PR G): da 1 a 8; vuoto = listino predefinito delle impostazioni.
 const priceList=input.priceList===undefined||input.priceList===null||(input.priceList as unknown)===''?undefined:input.priceList;
 if(priceList!==undefined&&(typeof priceList!=='number'||!Number.isSafeInteger(priceList)||priceList<1||priceList>8))fail('Listino: un numero da 1 a 8, oppure vuoto per il listino predefinito.');
 return {code,...(secondaryCode?{secondaryCode}:{}),name,...(vatNumber?{vatNumber}:{}),...(taxCode?{taxCode}:{}),...(legalAddress?{legalAddress}:{}),...(legalCap?{legalCap}:{}),...(legalCity?{legalCity}:{}),...(legalProvince?{legalProvince}:{}),...(delivery?{delivery}:{}),addresses,...(note?{note}:{}),...contacts,...(priceList!==undefined?{priceList}:{}),...(discounts?{discounts}:{})};
}
/** Clienti attivi in ordine di codice (per il nuovo ordine e la ricerca). */
export function activeCustomers(state:State):Customer[]{return (state.customers??[]).filter(c=>c.active).sort((a,b)=>a.code.localeCompare(b.code,'it',{numeric:true}));}
/** Ricerca per codice (anche «codice/secondario»), ragione sociale, P.IVA (anche con IT), codice fiscale, sede legale o indirizzo di consegna: tutte le parole devono comparire. */
export function customerMatches(c:Customer,query:string):boolean{
 const words=query.trim().toLocaleLowerCase('it').split(/\s+/).filter(Boolean);if(!words.length)return true;
 const hay=[c.code,c.secondaryCode,c.secondaryCode?`${c.code}/${c.secondaryCode}`:'',c.name,c.vatNumber,c.vatNumber?`IT${c.vatNumber}`:'',c.taxCode,c.legalAddress,c.legalCap,c.legalCity,c.legalProvince,...c.addresses.map(a=>`${a.label??''} ${a.address}`)].filter(Boolean).join(' ').toLocaleLowerCase('it');
 return words.every(w=>hay.includes(w));
}
/** Testo di un indirizzo di consegna per elenchi e documenti. */
export function addressText(a:{label?:string;address:string}):string{return a.label?`${a.label}: ${a.address}`:a.address;}
/**
 * Che cosa manca perché un cliente sia completo (decisione di Teo del 02/12/2026: «il cliente si puo salvare anche senza
 * tutti i dati e deve uscire da completare», «Se manca qualcosa»). Lista vuota = completo. Non blocca mai il salvataggio.
 */
export function customerMissing(c:{vatNumber?:string;taxCode?:string;legalAddress?:string;legalCap?:string;legalCity?:string;legalProvince?:string;delivery?:DeliveryMode|'';addresses:{address:string}[]}):string[]{
 const missing:string[]=[];
 if(!c.vatNumber)missing.push('partita IVA');
 if(!c.taxCode)missing.push('codice fiscale');
 if(!c.legalAddress)missing.push('indirizzo della sede legale');
 if(!c.legalCap)missing.push('CAP');
 if(!c.legalCity)missing.push('comune');
 if(!c.legalProvince)missing.push('provincia');
 // Il modo di consegna abituale è facoltativo (decisione di Teo del 02/12/2026: «No, toglila»): consegna o ritiro si
 // sceglie in ogni ordine. Se l'abituale è «noi», serve almeno un indirizzo di consegna.
 if(c.delivery==='noi'&&!c.addresses.length)missing.push('indirizzo di consegna');
 return missing;
}
/** Testo unico per elenco, scheda e anteprima: «Da completare: partita IVA, CAP.» */
/** Collaudo giro 1: cliente attivo senza telefono né email, da completare per poterlo chiamare (richiamo di un lotto). */
export function customerNoContact(c:{active?:boolean;phone?:string;email?:string;delivery?:DeliveryMode|''}):boolean{return c.active!==false&&!c.phone?.trim()&&!c.email?.trim();}
export function customerMissingText(missing:string[]):string{return missing.length?`Da completare: ${missing.join(', ')}.`:'';}
const CUSTOMER_FIELD_NAMES:Record<CustomerField,string>={code:'Codice',secondaryCode:'Codice secondario',name:'Ragione sociale',vatNumber:'Partita IVA',taxCode:'Codice fiscale',legalAddress:'Indirizzo sede legale',legalCap:'CAP',legalCity:'Comune',legalProvince:'Provincia',delivery:'Consegna',addresses:'Indirizzi di consegna',note:'Note',phone:'Telefono',email:'Email',gdo:'Cliente GDO',minResidualPercent:'Vita residua minima',deliveryWindow:'Orario di consegna',priceList:'Listino',discounts:'Sconti di TeamSystem'};
export type CustomerImportStatus='nuovo'|'aggiornato'|'invariato'|'errore';
export type CustomerRowPlan={row:number;code:string;name:string;status:CustomerImportStatus;errors:string[];warnings:string[];changes:string[];next?:CustomerInput;customerId?:string};
export type CustomerImportPlan={rows:CustomerRowPlan[];added:number;updated:number;unchanged:number;errors:number;fileError?:string};
/** Indirizzi della colonna indirizzo_consegna: separati da « | »; un nome facoltativo tra parentesi quadre all'inizio. */
export function parseAddressCell(value:string):{label?:string;address:string}[]{
 return value.split('|').map(part=>part.trim()).filter(Boolean).map(part=>{const m=/^\[([^\]]{1,60})\]\s*(.*)$/.exec(part);return m?{label:m[1].trim(),address:m[2].trim()}:{address:part};});
}
/**
 * Anteprima e conferma dell'import dei clienti, uguali nel browser e sul server: per codice, righe nuove, aggiornate,
 * uguali o con errori. Mai una cancellazione: una cella vuota tiene il valore salvato, gli indirizzi nuovi si aggiungono.
 */
export function planCustomerImport(state:State,input:unknown):CustomerImportPlan{
 const plan:CustomerImportPlan={rows:[],added:0,updated:0,unchanged:0,errors:0};
 if(!Array.isArray(input)||!input.length){plan.fileError='Il file non contiene clienti.';return plan;}
 if(input.length>CUSTOMER_IMPORT_MAX_ROWS){plan.fileError=`Il file contiene ${input.length} righe: al massimo ${CUSTOMER_IMPORT_MAX_ROWS} clienti per file.`;return plan;}
 const customers=state.customers??[];const byCode=new Map(customers.map(c=>[c.code,c]));const seen=new Map<string,number>();
 // Caratteri invisibili (spazi a larghezza zero, BOM) non contano mai come contenuto.
 const str=(v:unknown)=>typeof v==='string'?v.replace(/[\u200B-\u200D\u2060\uFEFF]/g,'').trim():'';
 const rows=input as CustomerRowInput[];
 // Codice e secondario di una riga: «1234/56» nel codice si divide; con cod_secondario pieno deve dire la stessa cosa.
 const codesOf=(raw:CustomerRowInput)=>{
  let code=str(raw?.code).toUpperCase();let secondary=str(raw?.secondaryCode);let error='';
  const slash=/^([^/]+)\/(.+)$/.exec(code);
  if(slash){const after=slash[2].trim();if(!secondary||secondary.toUpperCase()===after.toUpperCase()){code=slash[1].trim();secondary=secondary||after;}else error=`Codice «${code}» con il numero dopo la barra diverso da cod_secondario «${secondary}»: scrivi il codice senza la barra, oppure lo stesso numero in tutte e due.`;}
  return {code,secondary,error};
 };
 // P.IVA come sarà dopo il file (per l'avviso dei doppioni): quella del file se c'è, se no quella salvata.
 const finalVat=new Map<string,string>();for(const c of customers)if(c.vatNumber)finalVat.set(c.code,c.vatNumber);
 for(const raw of rows){const {code}=codesOf(raw);const vat=normalizeVatNumber(str(raw?.vatNumber));if(code&&vatNumberValid(vat))finalVat.set(code,vat);}
 for(const raw of rows){
  const row=typeof raw?.row==='number'&&Number.isSafeInteger(raw.row)?raw.row:plan.rows.length+2;
  const errors:string[]=[];const warnings:string[]=[];
  for(const issue of Array.isArray(raw?.issues)?raw.issues:[])if(issue&&typeof issue.text==='string')errors.push(issue.text);
  const codes=codesOf(raw);const code=codes.code;const secondary=codes.secondary;if(codes.error)errors.push(codes.error);
  const previous=code?byCode.get(code):undefined;
  if(code&&seen.has(code))errors.push(`Codice ${code} già alla riga ${seen.get(code)}: ogni cliente compare una sola volta nel file.`);
  if(code&&!seen.has(code))seen.set(code,row);
  // Mai una cancellazione: una cella piena che dopo la pulizia resta vuota (per esempio «-», «.» o «IT») è un errore.
  // Mai una cancellazione né un valore di riempimento: una cella piena senza lettere né cifre («-», «.», «—»), con solo
  // caratteri invisibili, oppure un segnaposto noto (n/a, nd, 0, IT dove non ha senso) è un errore della riga, per ogni campo.
  const placeholder=(field:CustomerField,original:unknown)=>{
   if(typeof original!=='string'||!original.trim())return false;
   const v=str(original);if(!v||!/[\p{L}\p{N}]/u.test(v))return true;
   // La provincia si controlla con l'elenco delle sigle (normalizeCustomer): niente casi speciali di segnaposto.
   if(field==='legalProvince')return false;
   const t=v.toLocaleLowerCase('it');
   if(['n/a','n.d.','n.d','n/d','-'].includes(t))return true;
   // NA e ND sono anche sigle vere (provincia di Napoli, un codice secondario): lì non sono segnaposto.
   if(['na','nd'].includes(t)&&field!=='secondaryCode')return true;
   if(t==='0'&&field!=='secondaryCode')return true;
   if(['it','it-'].includes(t)&&['vatNumber','taxCode','legalCap','addresses','legalAddress','legalCity'].includes(field))return true;
   return false;
  };
  const FIELD_LABELS:Partial<Record<CustomerField,string>>={secondaryCode:'Codice secondario',name:'Ragione sociale',vatNumber:'Partita IVA',taxCode:'Codice fiscale',legalAddress:'Indirizzo sede legale',legalCap:'CAP',legalCity:'Comune',legalProvince:'Provincia',note:'Note',addresses:'Indirizzo di consegna',phone:'Telefono',email:'Email',deliveryWindow:'Orario di consegna'};
  // Cliente già presente: la cella vuota tiene il valore salvato; cliente nuovo: la cella vuota vuol dire dato mancante.
  const leaveEmpty=previous?'Lascia la cella vuota per tenere il valore salvato, oppure scrivi il valore giusto.':'Lascia la cella vuota oppure scrivi il valore giusto.';
  // Un dato obbligatorio (la ragione sociale di un cliente nuovo) non si può lasciare vuoto: solo «scrivi il valore giusto».
  const notValue=(field:CustomerField,shown:string)=>errors.push(`${FIELD_LABELS[field]??field} «${shown}»: non è un valore. ${field==='name'&&!previous?'Scrivi il valore giusto.':leaveEmpty}`);
  for(const field of ['secondaryCode','name','vatNumber','taxCode','legalAddress','legalCap','legalCity','legalProvince','note','phone','email','deliveryWindow'] as const){const original=raw?.[field];if(placeholder(field,original))notValue(field,String(original).trim());}
  // «7001/-»: il secondario uscito dalla barra si controlla come la colonna cod_secondario.
  if(!str(raw?.secondaryCode)&&secondary&&placeholder('secondaryCode',secondary))errors.push(`Codice «${str(raw?.code)}»: dopo la barra «${secondary}» non è un codice secondario. Togli «/${secondary}» dal codice oppure scrivi il numero giusto.`);
  const addressParts=str(raw?.addresses)?String(raw!.addresses).split('|').filter(part=>part.trim()):[];
  for(const part of addressParts){const m=/^\s*\[([^\]]*)\]\s*(.*)$/.exec(part);const text=m?m[2]:part;if(text.trim()&&placeholder('addresses',text))notValue('addresses',text.trim());}
  const cell=(field:'vatNumber'|'taxCode',name:string,normalize:(v:string)=>string)=>{const v=str(raw?.[field]);const n=v?normalize(v):'';if(v&&!n&&!placeholder(field,raw?.[field]))errors.push(`${name} «${v}»: non è un valore. ${leaveEmpty}`);return n;};
  const vatText=cell('vatNumber','Partita IVA',normalizeVatNumber),taxText=cell('taxCode','Codice fiscale',normalizeTaxCode);
  const pick=(field:'name'|'legalAddress'|'legalCap'|'legalCity'|'legalProvince'|'note')=>{const v=str(raw?.[field]);return v||(previous?.[field]??'');};
  const deliveryText=str(raw?.delivery).toLocaleLowerCase('it');
  const delivery:DeliveryMode|undefined=!deliveryText?previous?.delivery:['noi',DELIVERY_NAMES.noi.toLocaleLowerCase('it')].includes(deliveryText)?'noi':['ritira','ritiro',DELIVERY_NAMES.ritira.toLocaleLowerCase('it')].includes(deliveryText)?'ritira':undefined;
  if(deliveryText&&!delivery)errors.push(`Consegna «${str(raw?.delivery)}»: scrivi «noi» oppure «ritira».`);
  const addresses:{id?:string;label?:string;address:string}[]=[...(previous?.addresses??[])];
  for(const a of parseAddressCell(str(raw?.addresses)).filter(a=>!a.address||!placeholder('addresses',a.address))){
   if(!a.address){errors.push(`Indirizzo di consegna «[${a.label}]»: manca l'indirizzo dopo il nome.`);continue;}
   const old=addresses.findIndex(x=>sameAddress(x.address)===sameAddress(a.address));if(old<0)addresses.push(a);else if(a.label&&addresses[old].label!==a.label)addresses[old]={...addresses[old],label:a.label};
  }
  const savedAddresses=previous?.addresses.length??0;
  if(addresses.length>CUSTOMER_ADDRESSES_MAX)errors.push(savedAddresses>=CUSTOMER_ADDRESSES_MAX?`Il cliente ha già ${savedAddresses} indirizzi di consegna salvati, il massimo: per aggiungerne uno, prima togline uno dalla scheda del cliente.`:`Con il file il cliente avrebbe ${addresses.length} indirizzi di consegna: al massimo ${CUSTOMER_ADDRESSES_MAX}${savedAddresses?` (${savedAddresses} già salvati)`:''}.`);
  // Un CSV salvato di nuovo da Excel perde gli zeri iniziali: lo dice la riga, invece del solo «servono 11 cifre».
  const lost='zeri iniziali persi: riapri il file originale o usa il modello .xlsx';
  const capText=str(raw?.legalCap);
  // Una cella già segnalata come segnaposto (per esempio «0») non riceve anche il messaggio degli zeri persi.
  if(/^\d{1,10}$/.test(vatText)&&!placeholder('vatNumber',raw?.vatNumber))errors.push(`Partita IVA ${vatText}: ${vatText.length} cifre invece di 11, ${lost}.`);
  if(/^\d{1,10}$/.test(taxText)&&!placeholder('taxCode',raw?.taxCode))errors.push(`Codice fiscale ${taxText}: ${taxText.length} cifre invece di 11, ${lost}.`);
  if(/^\d{1,4}$/.test(capText)&&!placeholder('legalCap',raw?.legalCap))errors.push(`CAP ${capText}: ${capText.length} cifre invece di 5, ${lost}.`);
  // Carichi (dal 11/12/2026): cella vuota = resta il salvato; GDO «sì»/«no»; vita residua «70», «70%» (mai 0,7).
  const gdoText=str(raw?.gdo).toLocaleLowerCase('it');
  const gdo=!gdoText?previous?.gdo===true:['sì','si','x','gdo'].includes(gdoText)?true:gdoText==='no'?false:undefined;
  if(gdoText&&gdo===undefined)errors.push(`GDO «${str(raw?.gdo)}»: scrivi sì o no.`);
  const residualText=str(raw?.minResidualPercent);const residualMatch=/^(\d{1,3})\s*%?$/.exec(residualText);
  const residual=!residualText?previous?.minResidualPercent:residualMatch?Number(residualMatch[1]):Number(residualText.replace('%','').trim().replace(',','.'));
  if(residualText&&!residualMatch&&typeof residual==='number'&&residual>0&&residual<1)errors.push(`Vita residua «${residualText}»: scrivi 70 per il 70 per cento.`);
  // Listino (PR G): da 1 a 8; cella vuota = resta il salvato. Nomi e listino generale li traduce in numero la pagina (G2).
  const listText=str(raw?.priceList);const listValue=!listText?previous?.priceList:/^[1-8]$/.test(listText)?Number(listText):undefined;
  // Revisione del reparto del 17/12/2026 (difetto 3): un listino che non c'è (0, 9, un nome che non è nelle impostazioni)
  // non blocca l'import: il cliente resta senza listino (predefinito, «da controllare») e la riga lo dice come avviso.
  if(listText&&listValue===undefined)warnings.push(`Listino «${listText}»: non è un listino da 1 a 8 né un nome delle impostazioni; il cliente resta senza listino (listino predefinito, da controllare).`);
  const next:CustomerInput={code,secondaryCode:secondary||previous?.secondaryCode||'',name:pick('name'),vatNumber:vatText||previous?.vatNumber||'',taxCode:taxText||previous?.taxCode||'',legalAddress:pick('legalAddress'),legalCap:pick('legalCap'),legalCity:pick('legalCity'),legalProvince:pick('legalProvince'),delivery:delivery??'',addresses,note:pick('note'),
   phone:str(raw?.phone)||previous?.phone||'',email:str(raw?.email)||previous?.email||'',gdo:gdo===true,minResidualPercent:residual??null,deliveryWindow:str(raw?.deliveryWindow)||previous?.deliveryWindow||'',priceList:listValue??null,
   // Sconti (G2): il file dei clienti non li porta, restano quelli salvati.
   ...(previous?.discounts?{discounts:previous.discounts}:{})};
  let normalized:ReturnType<typeof normalizeCustomer>|undefined;
  if(!errors.length){try{normalized=normalizeCustomer(next);}catch(e){if(e instanceof DomainError)errors.push(e.message);else throw e;}}
  const changes=normalized&&previous?customerChanges(normalizeCustomer(previous),normalized):[];
  if(normalized){
   const missing=customerMissing(normalized);if(missing.length)warnings.push(customerMissingText(missing));
   const others=normalized.vatNumber?[...finalVat].filter(([c,v])=>c!==code&&v===normalized!.vatNumber).map(([c])=>c):[];
   if(others.length)warnings.push(`Partita IVA uguale a quella ${others.length===1?`del cliente ${others[0]}`:`dei clienti ${others.slice(0,5).join(', ')}`}.`);
  }
  const status:CustomerImportStatus=errors.length?'errore':!previous?'nuovo':changes.length?'aggiornato':'invariato';
  plan.rows.push({row,code,name:normalized?.name??str(raw?.name),status,errors,warnings,changes,...(normalized?{next:{...normalized,delivery:normalized.delivery??''}}:{}),...(previous?{customerId:previous.id}:{})});
  if(status==='errore')plan.errors++;else if(status==='nuovo')plan.added++;else if(status==='aggiornato')plan.updated++;else plan.unchanged++;
 }
 if(customers.length+plan.added>CUSTOMERS_MAX)plan.fileError=`L'anagrafica prevede al massimo ${CUSTOMERS_MAX} clienti: con questo file sarebbero ${customers.length+plan.added}. Niente è stato importato.`;
 return plan;
}
/** Campi cambiati tra due schede normalizzate, con i nomi da mostrare (il codice dice anche quello di prima). */
export function customerChanges(before:ReturnType<typeof normalizeCustomer>,after:ReturnType<typeof normalizeCustomer>):string[]{
 const shape=(c:ReturnType<typeof normalizeCustomer>,field:CustomerField)=>JSON.stringify(field==='addresses'?c.addresses.map(a=>[a.label??'',a.address]):c[field]??'');
 return (Object.keys(CUSTOMER_FIELD_NAMES) as CustomerField[]).filter(field=>shape(before,field)!==shape(after,field)).map(field=>field==='code'?`codice ${before.code} → ${after.code}`:CUSTOMER_FIELD_NAMES[field]);
}
const customerSummary=(c:{code:string;name:string})=>`${c.code} · ${c.name}`;
/** Stessi controlli della scheda, più identificativi e stato attivo: per validateState (anche nel ripristino del backup). */
function checkCustomers(customers:unknown):void{
 if(!Array.isArray(customers)||customers.length>CUSTOMERS_MAX)fail('Archivio non valido: anagrafica clienti.');
 const ids=new Set<string>();const codes=new Set<string>();const addressIds=new Set<string>();
 for(const c of customers as Customer[]){
  if(!c||typeof c!=='object'||typeof c.id!=='string'||!c.id||ids.has(c.id)||typeof c.active!=='boolean'||!Array.isArray(c.addresses))fail('Archivio non valido: anagrafica clienti.');
  ids.add(c.id);
  try{normalizeCustomer(c);}catch(e){if(e instanceof DomainError)fail(`Archivio non valido: cliente ${String(c.code)}. ${e.message}`);throw e;}
  if(codes.has(c.code))fail(`Codice cliente ${c.code} duplicato nell’anagrafica.`);codes.add(c.code);
  for(const a of c.addresses){if(typeof a.id!=='string'||!a.id||addressIds.has(a.id))fail('Archivio non valido: indirizzi di consegna.');addressIds.add(a.id);}
 }
}
/** Returns a new state; never mutates input. Every operation appends an audit event; physical changes carry explicit moves. */
export function applyAction(previous:State,action:Action,context:Context={}):State{
 if(!action||typeof action!=='object'||typeof action.type!=='string')fail('Operazione non valida.');
 const state=structuredClone(previous);const now=context.now??new Date().toISOString();const today=todayRome(now);const id=context.id??(()=>crypto.randomUUID());
 const reservations=()=>reservationIndex(state);
 const lotById=(lotId:string)=>state.lots.find(row=>row.id===lotId)??fail('Lotto non trovato.');
 /** Giro 3: un reso in quarantena non si ordina, non si prende al posto di un altro lotto e non parte. */
 const notReturn=(lot:Lot)=>lot.returnRef?fail(`Il lotto ${lot.code} è un reso in quarantena: non si può ordinare né caricare.`):lot;
 const orderById=(orderId:string)=>state.orders.find(row=>row.id===orderId)??fail('Ordine non trovato.');
 const productOf=(lot:Lot)=>state.products.find(p=>p.id===lot.productId)!;
 const moves:Move[]=[];const move=(lot:Lot,delta:number,kind:Move['kind'],day?:string)=>{lot.quantity+=delta;moves.push({lotId:lot.id,delta,kind,...(day?{day}:{})});};
 const free=(lot:Lot)=>lot.quantity-lot.blocked-(reservations().get(lot.id)??0);
 let detail='';
 /** Nuovo cliente con i controlli dell'anagrafica (customer.add, anche dalla finestra «Nuovo ordine»). */
 const addCustomer=(st:State,raw:CustomerInput):Customer=>{
  const customers=st.customers??=[];
  if(customers.length>=CUSTOMERS_MAX)fail(`L'anagrafica prevede al massimo ${CUSTOMERS_MAX} clienti.`);
  const input=normalizeCustomer(raw);
  const same=customers.find(c=>c.code===input.code);
  if(same&&!same.active)fail(`Il codice ${input.code} è del cliente disattivato «${same.name}»: riattivalo nella pagina Clienti, poi sceglilo dall'elenco.`);
  if(same)fail(`Il codice cliente ${input.code} esiste già (${same.name}): sceglilo dall'elenco.`);
  const customer:Customer={id:id(),...input,addresses:input.addresses.map(a=>({...a,id:id()})),active:true};
  customers.push(customer);return customer;
 };
 /** Carico della produzione (decisione di Teo, 14/11/2026): solo con carico attivo e area scelta; movimento esplicito. */
 const loadInto=(session:Session,quantity:number,kind:Move['kind']):string=>{
  const product=state.products.find(p=>p.id===session.productId)!;const unit=session.unit??product.unit;
  if(quantity<=0)return 'Nessun cartone buono da caricare.';
  const area=ensureArea(state,state.settings!.productionArea!);
  const target=state.lots.find(l=>l.productId===session.productId&&l.code===session.lotCode&&l.area===area&&l.expiry===session.expiry&&!l.returnRef)??(()=>{const lot:Lot={id:id(),productId:session.productId,code:session.lotCode,expiry:session.expiry,area,quantity:0,blocked:0};state.lots.push(lot);return lot;})();
  number(target.quantity+quantity,'Giacenza');move(target,quantity,kind);product.inUse=true;
  session.stockLoaded=true;session.loadedLotId=target.id;session.loadedQuantity=(session.loadedQuantity??0)+quantity;
  return `Magazzino: caricati ${quantity} ${unit} nel lotto ${target.code} (scadenza ${target.expiry}) in ${area}.`;
 };
 const loadProduction=(session:Session):string=>{
  if(state.settings?.autoLoad===false)return 'Carico automatico disattivato: registra l’entrata a mano.';
  if(!productionArea(state))return 'Area di carico non impostata (Configurazione → Produzione ed etichette): carico non eseguito, registra l’entrata a mano.';
  session.autoLoad=true;
  return loadInto(session,(session.cartons-(session.scrapCartons??0))*session.unitsPerBox,'produce');
 };
 /**
  * Passo 2 («da produrre», decisioni di Teo del 02/12/2026). Assegnazione da sola (D2): la merce valida libera va agli
  * ordini in attesa ('reserved' e 'partial' con «da produrre», mai 'prepared': B3), prima la data consigliata più vicina,
  * poi gli ordini senza data in ordine di creazione; lotti FEFO validi alla data più tarda fra la data consigliata e oggi.
  * Rilascio (D2b): la merce prenotata che si blocca, si rettifica, si scarta, si consuma o si corregge in meno (lo spostamento
  * invece porta la prenotazione con la merce, moveReservation)
  * torna «da produrre», dall'ordine con la data più lontana (senza data per ultimi); mai dagli ordini pronti (B5).
  * Ogni assegnazione e ogni rilascio restano nel registro dell'ordine (B0) e nello storico (assigned).
  */
 const assigned:string[]=[];
 /** Rilasci su ordini senza la scelta E1: il segno «scelta da fare» resta solo se alla fine dell'evento c'è ancora da produrre. */
 const pendingNotes:{order:Order;entry:OrderLogEntry;index:number}[]=[];
 const lotName=(lot:Lot)=>{const p=productOf(lot);return `${p.code} lotto ${lot.code}`;};
 const unitOf=(productId:string)=>state.products.find(p=>p.id===productId)?.unit??'';
 const logOrder=(order:Order,lot:Lot,delta:number,pending=false,own=false):OrderLogEntry=>{const entry:OrderLogEntry={at:now,lotId:lot.id,delta,cause:action.type,productId:lot.productId,lotCode:lot.code,...(pending?{choicePending:true as const}:{}),...(own?{own:true as const}:{})};order.log=[...(order.log??[]),entry].slice(-ORDER_LOG_MAX);return entry;};
 // A56-1: il «da produrre» blocca l'articolo solo finché l'ordine è aperto (productLockReason), senza accendere inUse.
 const addToProduce=(order:Order,productId:string,quantity:number)=>{const list=order.toProduce??=[];const row=list.find(x=>x.productId===productId);if(row)row.quantity+=quantity;else list.push({productId,quantity});};
 const assignWaiting=()=>{
  const waiting=state.orders.map((o,i)=>({o,i})).filter(x=>(x.o.status==='reserved'||x.o.status==='partial')&&orderToProduceTotal(x.o)>0)
   .sort((a,b)=>a.o.date&&b.o.date?a.o.date.localeCompare(b.o.date)||a.i-b.i:a.o.date?-1:b.o.date?1:a.i-b.i);
  if(!waiting.length)return;
  // P1 (revisione del 07/12/2026): prenotazioni e merce libera calcolate una volta sola, dopo i rilasci dell'operazione,
  // e aggiornate a ogni riga assegnata; gli articoli senza merce libera valida oggi si saltano senza cercare lotti.
  const index=reservationIndex(state);const lotsOf=new Map<string,Lot[]>();const freeOf=new Map<string,number>();
  for(const lot of state.lots){
   if(lot.returnRef)continue;
   const list=lotsOf.get(lot.productId);if(list)list.push(lot);else lotsOf.set(lot.productId,[lot]);
   const f=lotAvailable(lot,index.get(lot.id)??0,today);if(f>0)freeOf.set(lot.productId,(freeOf.get(lot.productId)??0)+f);
  }
  for(const {o} of waiting){
   const minExpiry=o.date&&o.date>today?o.date:undefined;
   for(const need of o.toProduce!){
    if(!freeOf.get(need.productId))continue;
    const plan=allocateFefo({...state,lots:lotsOf.get(need.productId)!},need.productId,need.quantity,today,index,minExpiry);
    for(const l of plan.lines){
     const lot=lotsOf.get(need.productId)!.find(x=>x.id===l.lotId)!;
     const line=o.lines.find(x=>x.lotId===l.lotId);if(line)line.quantity+=l.quantity;else o.lines.push({lotId:l.lotId,quantity:l.quantity,shipped:0});
     index.set(l.lotId,(index.get(l.lotId)??0)+l.quantity);freeOf.set(need.productId,freeOf.get(need.productId)!-l.quantity);
     need.quantity-=l.quantity;logOrder(o,lot,l.quantity);
     assigned.push(`assegnati ${l.quantity} ${unitOf(need.productId)} di ${lotName(lot)} all’ordine ${o.customer}`);
    }
   }
   o.toProduce=o.toProduce!.filter(x=>x.quantity>0);if(!o.toProduce.length)delete o.toProduce;
  }
 };
 /** Toglie `need` unità prenotate dal lotto (D2b). Rifiuta se servirebbe toccare un ordine pronto (B5). */
 const release=(lot:Lot,need:number,blocking=false)=>{
  if(need<=0)return;
  const holders=state.orders.map((o,i)=>({o,i,line:activeOrder(o)?o.lines.find(l=>l.lotId===lot.id&&l.quantity>l.shipped):undefined})).filter(x=>x.line);
  const open=holders.filter(x=>x.o.status!=='prepared')
   .sort((a,b)=>a.o.date&&b.o.date?b.o.date.localeCompare(a.o.date)||b.i-a.i:a.o.date?-1:b.o.date?1:b.i-a.i);
  let left=need;
  for(const {o,line} of open){
   if(left<=0)break;const take=Math.min(left,line!.quantity-line!.shipped);
   line!.quantity-=take;if(!line!.quantity)o.lines=o.lines.filter(l=>l!==line);
   addToProduce(o,lot.productId,take);const pending=o.waitAll===undefined;const entry=logOrder(o,lot,-take,pending);left-=take;
   if(pending)pendingNotes.push({order:o,entry,index:assigned.length});
   assigned.push(`tornati «da produrre» ${take} ${unitOf(lot.productId)} di ${lotName(lot)} nell’ordine ${o.customer}${pending?' (scelta del cliente da fare)':''}`);
  }
  if(left>0)heldFail(lot,holders,blocking);
 };
 /**
  * Merce del lotto che non si può togliere (B5 e collaudo F1): di un ordine pronto, oppure il cartone rotto tenuto per lo
  * scarto con brokenOf (reservationIndex), che nessun rilascio e nessuno spostamento toccano.
  */
 /** «Annulla pronto» di un ordine (order.unprepare e «Annulla pronto e blocca» di lot.block): stesso testo nello storico. */
 const unprepareOrder=(order:Order,reason:string,n:number):string=>{
  // Collaudo F1 (difetti 1 e 2): con un cartone rotto da scartare, anche «da decidere», il pronto non si annulla; prima lo
  // scarto con brokenOf (la risposta dell'amministrazione), così il cartone non torna merce buona e non va ad altri.
  const open=preparedBrokenOpen(order);
  if(open.length)fail(`Nel pronto${action.type==='lot.block'?` dell’ordine ${order.customer}`:''} c’è un cartone rotto con lo scarto da registrare (${brokenList(open)}): registra prima lo scarto, poi annulla il pronto.`);
  // Revisione 17/12 (difetto 2): l'ordine torna com'era prima della conferma; quello che non torna lo dice lo storico.
  const plan=confirmUndoPlan(state,order,today);const undoNotes=confirmUndoText(plan,state.lots);
  for(const u of plan.lines){
   const lot=lotById(u.lotId);const line=order.lines.find(l=>l.lotId===u.lotId);
   if(line)line.quantity+=u.quantity;else order.lines.push({lotId:u.lotId,quantity:u.quantity,shipped:0});
   logOrder(order,lot,u.quantity,false,true);
  }
  order.lines=order.lines.filter(l=>l.quantity>0);
  for(const t of plan.toProduce){
   if(t.quantity>0)addToProduce(order,t.productId,t.quantity);
   else{const row=order.toProduce?.find(x=>x.productId===t.productId);if(row)row.quantity-=Math.min(row.quantity,-t.quantity);}
  }
  if(order.toProduce){order.toProduce=order.toProduce.filter(x=>x.quantity>0);if(!order.toProduce.length)delete order.toProduce;}
  const was=order.prepared;order.status=order.lines.some(l=>l.shipped>0)?'partial':'reserved';delete order.prepared;
  // Osservatore 14/12: con il documento già emesso resta una voce in «Da correggere», come per «Annulla tutto».
  // S3 e collaudo 8, giro 3: una voce per documento e numero, testo calcolato da annulledText (noteAnnulled).
  const view=order.ts?noteAnnulled('pronto',order,[order],order.ts):undefined;
  const tsNote=!order.ts?.number?'':view&&view.case!=='fermo'?` Voce in «Da correggere in TeamSystem»: ${view.body}`:` ${docWords(order.ts.kind).Il} ${tsDocName(order.ts)} resta ${docWords(order.ts.kind).emesso} in TeamSystem: se la merce non parte, annull${docWords(order.ts.kind).lo} lì.`;
  // PEDANE (P6, caso 24): le pedane in uscita tornano in cella così come sono; interruttore spento = niente.
  if(state.palletCfg?.on===true)palletsBackToCell(state,order.id,today);
  return `Ordine ${order.customer}: pronto dell’uscita ${n} annullato. Motivo: ${reason}.${was?.confirm?' Conferma del carico annullata.':''}${undoNotes.length?` ${undoNotes.join(' ')}`:''} La merce della pedana torna al suo posto in cella. Giacenza fisica invariata.${tsNote}`;
 };
 /** Cartoni rotti decisi e non ancora scartati del lotto (contati da reservationIndex). */
 const heldOf=(lot:Lot)=>state.orders.flatMap(o=>openBroken(o)).filter(b=>b.lotId===lot.id&&!b.decide).reduce((t,b)=>t+b.quantity,0);
 const heldFail=(lot:Lot,holders:{o:Order}[],blocking=false):never=>{
  const ready=holders.find(x=>x.o.status==='prepared')?.o;
  // Correzione giro 1 (osservatore T2): chi blocca un lotto non conforme non deve leggere «registra prima la partenza».
  if(ready&&blocking)fail(`Il lotto ${lot.code} è nell’ordine ${ready.customer}, già pronto: non farlo partire. Apri l’ordine, «Annulla pronto», poi blocca il lotto.`);
  if(ready)fail(`Il lotto ${lot.code} è prenotato dall’ordine ${ready.customer}, che è pronto: registra prima la partenza oppure «Annulla pronto».`);
  const held=heldOf(lot);
  return fail(held===1?`Nel lotto ${lot.code} c’è 1 ${productOf(lot).unit} del cartone rotto con lo scarto da registrare: registra prima lo scarto dal carico.`:`Nel lotto ${lot.code} ci sono ${held} ${productOf(lot).unit} di cartoni rotti con lo scarto da registrare: registra prima lo scarto dal carico.`);
 };
 /**
  * Spostamento di merce prenotata (revisione del 06/12/2026): la prenotazione va con la merce. Le righe degli ordini
  * passano dal lotto di partenza a quello di arrivo (stesso articolo, codice e scadenza), dalla data più lontana; nessun
  * rilascio e nessuna riassegnazione ad altri ordini. Mai dagli ordini pronti: il pronto è fatto sul lotto di partenza.
  */
 const moveReservation=(from:Lot,to:Lot,need:number)=>{
  if(need<=0)return;
  const holders=state.orders.map((o,i)=>({o,i,line:activeOrder(o)?o.lines.find(l=>l.lotId===from.id&&l.quantity>l.shipped):undefined})).filter(x=>x.line);
  const open=holders.filter(x=>x.o.status!=='prepared')
   .sort((a,b)=>a.o.date&&b.o.date?b.o.date.localeCompare(a.o.date)||b.i-a.i:a.o.date?-1:b.o.date?1:b.i-a.i);
  let left=need;
  for(const {o,line} of open){
   if(left<=0)break;const take=Math.min(left,line!.quantity-line!.shipped);
   line!.quantity-=take;if(!line!.quantity)o.lines=o.lines.filter(l=>l!==line);
   const dest=o.lines.find(l=>l.lotId===to.id);if(dest)dest.quantity+=take;else o.lines.push({lotId:to.id,quantity:take,shipped:0});
   logOrder(o,from,-take);logOrder(o,to,take);left-=take;
   assigned.push(`prenotazione spostata con la merce: ${take} ${unitOf(from.productId)} di ${lotName(from)} dell’ordine ${o.customer} da ${from.area} a ${to.area}`);
  }
  if(left>0)heldFail(from,holders);
 };
 /**
  * Scarto del cartone rotto di una conferma (F1, lot.scrap con brokenOf): trova la voce, risponde al «da decidere»
  * chiudendo la quantità sulla riga dell'ordine (con il Sì torna «da produrre») e pretende merce libera: lo scarto
  * non chiama release, quindi nessun altro ordine cambia. Restituisce il testo per lo storico.
  */
 /** Cartoni rotti da scartare, per i messaggi: «00123 lotto 261204 × 1». */
 const brokenList=(list:OpenBroken[])=>list.map(b=>{const lot=lotById(b.lotId);return `${productOf(lot).code} lotto ${lot.code} × ${b.quantity}`;}).join(', ');
 /** Pronto in corso con cartoni rotti da scartare: «Annulla pronto» e la perdita del pronto si rifiutano (collaudo F1). */
 const preparedBrokenOpen=(o:Order)=>o.status==='prepared'?openBroken(o).filter(b=>b.n===o.prepared?.n):[];
 const scrapBroken=(lot:Lot,quantity:number,raw:unknown,fromBlocked:unknown):string=>{
  const bo=raw as {orderId?:unknown;n?:unknown;later?:unknown}|null;
  if(!bo||typeof bo!=='object'||typeof bo.orderId!=='string'||typeof bo.n!=='number'||!Number.isSafeInteger(bo.n))fail('Cartone rotto: ordine o uscita non validi.');
  const o=orderById(bo!.orderId as string);const n=bo!.n as number;const unit=productOf(lot).unit;
  const p=o.prepared?.n===n?o.prepared:exitDocuments(o,n)[0]?.prepared;
  const entry=p?.broken?.find(b=>b.lotId===lot.id&&!b.scrapped)??fail(`Nessun cartone rotto da registrare per questo lotto nell’uscita ${n} dell’ordine.`);
  if(quantity!==entry.quantity)fail(`Lo scarto del cartone rotto è di ${entry.quantity} ${unit}.`);
  if(fromBlocked!==false)fail('Lo scarto del cartone rotto prende solo merce libera, non bloccata.');
  let answer='';
  if(entry.decide){
   if(typeof bo!.later!=='boolean')fail('Cartone rotto da decidere: indica se il cliente lo vuole dopo.');
   const later=bo!.later as boolean;
   if(activeOrder(o)){
    const line=o.lines.find(l=>l.lotId===lot.id);const row=o.prepared?.lines.find(l=>l.lotId===lot.id);
    const residual=line?line.quantity-line.shipped-(row?.quantity??0):0;
    if(residual<quantity)fail(`Il cartone rotto non è più prenotato dall’ordine ${o.customer}: registra lo scarto senza il collegamento al carico.`);
    line!.quantity-=quantity;if(!line!.quantity)o.lines=o.lines.filter(l=>l!==line);
    if(row&&o.prepared){row.open-=quantity;if(row.quantity===row.open){delete row.reason;delete row.note;}if(!row.open)o.prepared.lines=o.prepared.lines.filter(l=>l!==row);}
    logOrder(o,lot,-quantity,false,o.status==='prepared'&&o.prepared?.n===n);
    if(later){const pendingBefore=orderChoicePending(o);addToProduce(o,lot.productId,quantity);if(o.waitAll===undefined&&!pendingBefore)o.waitAll=false;}
    else if(o.status==='partial'&&o.lines.every(l=>l.shipped===l.quantity)&&!orderToProduceTotal(o)){o.status='dispatched';o.closedAt=now;}
   }
   entry.later=later;delete entry.decide;answer=` Il cliente ${later?'lo vuole dopo':'non lo vuole'}.`;
  }
  // Il cartone deciso è tenuto fuori dalla merce libera (reservationIndex): segnato scartato, torna libero per questo scarto.
  entry.scrapped=true;
  if(quantity>free(lot))fail(`Lo scarto del cartone rotto prende solo merce libera: nel lotto ${lot.code} ne restano ${Math.max(0,free(lot))} ${unit} libere.`);
  return ` Cartone rotto dell’ordine ${o.customer}, uscita ${n}.${answer}`;
 };
 /** Merce prenotata del lotto (righe aperte degli ordini attivi). */
 const reservedOf=(lot:Lot)=>reservations().get(lot.id)??0;
 const toProduceText=(o:Order,withUnit=true)=>orderToProduceText(state.products,o,withUnit);
 /*
  * ===== Riporto al prossimo ordine (PR F, F15; fatti fissi di Teo del 14/12/2026) =====
  * Si riporta solo la parte da produrre (senza lotto né prenotazione) di un ordine senza pronto e senza documenti. Il prezzo
  * segue la regola di linePrices (lib/order-price.ts): i riporti entrati nell'ordine coprono per primi le sue quantità,
  * quindi la parte tolta (la coda del da produrre) ha prima il prezzo dell'ordine e poi quello dei riporti entrati.
  */
 const carryQtyText=(items:{productId:string;quantity:number}[])=>items.map(x=>{const p=state.products.find(y=>y.id===x.productId);return `${p?.code??'articolo'} ${x.quantity} ${p?.unit??''}`.trim();}).join(', ');
 const carryDay=(day:string)=>day.split('-').slice(1).reverse().join('/');
 /*
  * Riporti entrati e poi non più nell'ordine (revisione del reparto 17/12, punto 3). Regola di order.cancel: la merce
  * dell'ordine copre per prima i riporti, nell'ordine delle voci. trimCarried toglie dalla coda di order.carried la parte
  * oltre `keep` (quantità dell'articolo che resta nell'ordine) e dice quanto ha tolto da ogni voce; carriedBack rimette in
  * attesa una parte di una voce, come order.cancel (stesso id se libero, origine, prezzo, times, ora della messa da parte).
  */
 const trimCarried=(order:Order,productId:string,keep:number):{c:OrderCarried;quantity:number}[]=>{
  const list=(order.carried??[]).filter(c=>c.productId===productId);
  let excess=list.reduce((t,c)=>t+c.quantity,0)-Math.max(0,keep);const cut:{c:OrderCarried;quantity:number}[]=[];
  for(const c of [...list].reverse()){if(excess<=0)break;const quantity=Math.min(c.quantity,excess);excess-=quantity;cut.unshift({c:{...c},quantity});c.quantity-=quantity;}
  if(cut.length){order.carried=order.carried!.filter(c=>c.quantity>0);if(!order.carried.length)delete order.carried;}
  return cut;
 };
 const carriedBack=(order:Order,parts:{c:OrderCarried;quantity:number}[],why:string):Carryover[]=>{
  if(!order.customerId)return [];
  const label=`${order.customerRef?.number?`n. ${order.customerRef.number} `:''}del ${carryDay(todayRome(order.createdAt??now))}`;
  const used=new Set((state.carryovers??[]).map(x=>x.id));const back:Carryover[]=[];
  for(const {c,quantity} of parts){
   if(quantity<=0)continue;
   const carryId=used.has(c.carryId)?id():c.carryId;used.add(carryId);
   back.push({id:carryId,customerId:order.customerId,productId:c.productId,quantity,fromOrderId:c.fromOrderId,...(c.fromCustomerOrderNo?{fromCustomerOrderNo:c.fromCustomerOrderNo}:{}),fromDate:c.fromDate,times:c.times,...(c.price?{price:c.price}:{}),at:c.at??now,...(context.actor?{by:context.actor}:{}),note:`tornato dall’ordine ${label}: ${why}`});
  }
  if(back.length)(state.carryovers??=[]).push(...back);
  return back;
 };
 const carryOut=(order:Order,productId:string,quantity:number):OrderCarriedOut[]=>{
  const own=order.prices?.[productId];
  const productLines=order.lines.filter(l=>state.lots.find(x=>x.id===l.lotId)?.productId===productId).reduce((t,l)=>t+l.quantity,0);
  const part=(order.toProduce??[]).find(x=>x.productId===productId)!;
  const total=productLines+part.quantity;const from=total-quantity;
  // Porzioni: [inizio, fine) delle quantità dell'articolo nell'ordine, coperte dai riporti entrati (in ordine).
  const portions:{quantity:number;price?:LinePrice;times:number}[]=[];let start=0;let covered=0;
  for(const c of (order.carried??[]).filter(x=>x.productId===productId)){
   const end=Math.min(start+c.quantity,total);const overlap=Math.max(0,end-Math.max(start,from));
   if(overlap>0){portions.push({quantity:overlap,price:c.price??own,times:c.times+1});covered+=overlap;}
   start=end;
  }
  if(quantity>covered)portions.unshift({quantity:quantity-covered,price:own,times:1});
  const merged:typeof portions=[];
  for(const x of portions){const same=merged.find(y=>y.times===x.times&&JSON.stringify(y.price)===JSON.stringify(x.price));if(same)same.quantity+=x.quantity;else merged.push({...x});}
  const out:OrderCarriedOut[]=[];const list=state.carryovers??=[];
  for(const x of merged){
   const listDate=x.price?.listDate??order.priceDate;
   const priceOut:LinePrice|undefined=x.price?{...x.price,...(listDate?{listDate}:{}),source:'riporto'}:undefined;
   const entry:Carryover={id:id(),customerId:order.customerId!,productId,quantity:x.quantity,fromOrderId:order.id,...(order.customerRef?.number?{fromCustomerOrderNo:order.customerRef.number}:{}),fromDate:todayRome(order.createdAt??now),times:x.times,...(priceOut?{price:priceOut}:{}),at:now,...(context.actor?{by:context.actor}:{})};
   list.push(entry);out.push({carryId:entry.id,productId,quantity:x.quantity,at:now,...(context.actor?{by:context.actor}:{})});
  }
  // Revisione del reparto 17/12 (punto 3): la parte riportata che esce di nuovo non resta anche in order.carried.
  trimCarried(order,productId,from);
  part.quantity-=quantity;
  if(!part.quantity)order.toProduce=order.toProduce!.filter(x=>x!==part);
  if(!order.toProduce!.length){delete order.toProduce;delete order.waitAll;}
  (order.carriedOut??=[]).push(...out);
  return out;
 };
 /** Pedane scelte a mano che dopo il riporto non tornano più: tolte, di nuovo automatiche (lib/pallet-plan.ts). */
 const palletsAfterCarry=(order:Order):string=>{
  if(!order.pallets)return '';
  if(!orderPalletProblems(state,orderPalletNeed(state,order),order.pallets,false).problems.length)return '';
  delete order.pallets;return ' Pedane da rifare: quelle scelte a mano non tornano più, di nuovo in automatico.';
 };
 /** Voce di «Da correggere in TeamSystem» (giro 1): resta finché l'amministrazione non la chiude (ts.fixDone). */
 /** Un reso è rientrato in cella libero (giro 2): gli ordini in attesa lo prendono come ogni merce valida che entra. */
 let assignAfterTransfer=false;
 /** Voci di «Da correggere in TeamSystem» uscite per il tetto (giro 2): si scrivono nello storico dell'evento. */
 const fixesDropped:string[]=[];
 /**
  * S2 (revisione del reparto, 14/12/2026; flusso di Teo: il foglio confermato viene prima del documento): con una riga del
  * pronto ancora segnata «Il magazziniere ha preso un altro lotto» il documento non si passa e non si numera.
  */
 const altLotBlock=(o:Order,after='')=>{
  const line=o.status==='prepared'?o.prepared?.lines.find(l=>l.altLot===true&&l.quantity>0):undefined;if(!line)return;
  const lot=lotById(line.lotId);
  fail(`Nel pronto di ${o.customer} la riga del lotto ${lot.code} (${productOf(lot).code}) è segnata «Il magazziniere ha preso un altro lotto»: prima registra il lotto preso davvero con «Lotto preso diverso» (o, per i rimanenti di una riga già cambiata, «nessun cambio»). Il documento si fa con i lotti confermati dal magazzino.${after}`);
 };
 const addFix=(kind:TsFixKind,text:string,order?:Order,doc?:string)=>{
  // Giro 2 (punto 6): spostando di nuovo la consegna la voce «spostato» dello stesso ordine si sostituisce.
  // Giro 4: resi e consegna non riuscita dello stesso documento fanno una voce sola, aggiornata con il totale.
  const kept=(state.tsFixes??[]).filter(f=>!(kind==='spostato'&&order&&f.kind==='spostato'&&f.orderId===order.id)&&!(doc&&f.doc===doc));
  const list=[...kept,{id:id(),at:now,kind,text,...(order?{customer:order.customer,orderId:order.id}:{}),...(doc?{doc}:{})}];
  // Oltre il tetto la voce più vecchia esce, ma lo storico lo dice: nessuna voce aperta sparisce in silenzio.
  if(list.length>TS_FIXES_MAX)for(const f of list.splice(0,list.length-TS_FIXES_MAX))fixesDropped.push(f.text);
  state.tsFixes=list;
 };
 /**
  * Pedane proposte in automatico (F4b): versione v+1 con swapInPallets, auto:true, il motivo della correzione e mezzo, EPAL
  * e autista della versione prima. want: cartoni per lotto che devono tornare. Restituisce la frase per lo storico.
  */
 const autoLoad=(target:OrderPrepared,fromId:string,toId:string,quantity:number,reason:string,want:Map<string,number>):string=>{
  const previous=target.loads!.at(-1)!;
  const version:LoadConfirm={v:previous.v+1,at:now,...(context.actor?{by:context.actor}:{}),reason,pallets:swapInPallets(previous.pallets,fromId,toId,quantity),auto:true,
   ...(previous.vehicleId?{vehicleId:previous.vehicleId}:{}),...(previous.epalOut!==undefined?{epalOut:previous.epalOut}:{}),...(previous.driver?{driver:previous.driver}:{})};
  const trimmed=pushLoad(target,version);
  const off=sumsDiffer(palletSums(version.pallets),want);
  return ` ${loadText(state,version)} Pedane proposte in automatico: controlla sul foglio.${off?' Le pedane non tornano con i lotti: ricontrollale e correggile.':''}${trimmed?' Versioni intermedie nello storico.':''}`;
 };
 /**
  * Voce «annullato» (S3, collaudo 8 e giro 3): gli ordini `gone` hanno perso il documento emesso `ts` con l'azione `how`
  * fatta su `acting`. Una voce per numero e documento (cliente e indirizzo): una voce aperta dello stesso documento e numero
  * (anche scritta prima, senza il fatto: stesso ordine o stesso documento e il numero nel testo) si unisce a questa, che va
  * sull'ordine dell'ultima azione. Il testo lo calcola annulledText; restituisce il calcolo, per lo storico.
  */
 const noteAnnulled=(how:TsAnnulled['how'],acting:Order,gone:Order[],ts:OrderTs)=>{
  if(!ts.number||!ts.date)return undefined;
  const doc=tsDocKey(acting,false);const series=docSeriesKey(ts.kind,ts.date);const tag=`${docWords(ts.kind).il} ${tsDocName(ts)} `;
  const ids=gone.map(o=>o.id);
  const sameDoc=(id:string)=>{const o=state.orders.find(x=>x.id===id);return Boolean(o&&tsDocKey(o,false)===doc);};
  const open=(state.tsFixes??[]).filter(f=>f.kind==='annullato'&&(f.ann?f.ann.number===ts.number&&docSeriesKey(f.ann.kind,f.ann.date)===series&&f.ann.doc===doc:f.orderId!==undefined&&(ids.includes(f.orderId)||sameDoc(f.orderId))&&f.text.includes(tag)));
  // Collaudo 9, giro 1: al massimo gli ultimi ANNULLED_ORDERS_MAX ordini, così l'azione riesce sempre (validateState).
  const orders=[...new Set([...open.flatMap(f=>f.ann?.orders??[f.orderId!]),...ids])].slice(-ANNULLED_ORDERS_MAX);
  if(open.length)state.tsFixes=state.tsFixes!.filter(f=>!open.includes(f));
  addFix('annullato','',acting);
  const fix=state.tsFixes!.at(-1)!;fix.ann={kind:ts.kind,number:ts.number,date:ts.date,doc,orders,how};
  const view=annulledText(state,fix)!;fix.text=view.text;if(view.held.length)fix.ann.held=view.held;
  return view;
 };
 /**
  * Voce «Da correggere in TeamSystem» di un documento con resi o consegna non riuscita (giro 4): i totali rientrati per
  * articolo e lotto, letti dalle uscite (returned), e una sola voce per documento.
  */
 const docFix=(key:string,want:{kind:DocKind;number:string})=>{
  const exits=sentExits(state,{...want,year:key.split('|')[2]});if(!exits.length)return;
  const totals=new Map<string,{unit:string;code:string;lot:string;qty:number}>();const failedFor:string[]=[];
  for(const ex of exits){
   if(ex.first.failed&&!failedFor.includes(ex.order.customer))failedFor.push(ex.order.customer);
   for(const r of ex.first.returned??[]){
    const lot=state.lots.find(l=>l.id===r.lotId);if(!lot||r.quantity<=0)continue;const p=productOf(lot);
    const k=`${p.id}|${lot.code}`;const t=totals.get(k)??{unit:p.unit,code:p.code,lot:lot.code,qty:0};t.qty+=r.quantity;totals.set(k,t);
   }
  }
  const customers=[...new Set(exits.map(ex=>ex.order.customer))].join(', ');
  const back=[...totals.values()].map(t=>`${t.qty} ${t.unit} ${t.code} lotto ${t.lot}`).join('; ');
  const name=`${docName(want)} del ${dmy(exits[0].date)}`;
  if(failedFor.length)addFix('non-riuscita',`Consegna non riuscita con ${name} (${failedFor.join(', ')}). Rientrati in tutto: ${back}. Fai la nota di credito o annulla il documento in TeamSystem.`,exits.find(ex=>ex.first.failed)!.order,key);
  else addFix('reso',`Resi con ${name} (${customers}): ${back}. Fai la nota di credito o correggi il documento in TeamSystem.`,exits[0].order,key);
 };
 /** Esito del reso «torna merce buona»: su un record senza reso dello stesso lotto, nell'area scelta (anche la stessa). */
 const releaseReturn=(lot:Lot,quantity:number,area:string)=>{
  let target=state.lots.find(row=>row.productId===lot.productId&&row.code===lot.code&&row.expiry===lot.expiry&&row.area===area&&!row.returnRef);
  if(!target){target={id:id(),productId:lot.productId,code:lot.code,expiry:lot.expiry,area,quantity:0,blocked:0};state.lots.push(target);}
  lot.blocked-=quantity;move(lot,-quantity,'transfer');move(target,quantity,'transfer');assignAfterTransfer=true;
 };
 /**
  * Partenza (order.dispatch) e scarico al numero del documento (F6, ts.issue): lo stesso corpo, così lo scarico automatico
  * fa esattamente quello che faceva la partenza a mano. auto: carico dalle pedane confermate (load) e data del documento
  * nei movimenti (day) se diversa da oggi; mai legacyDispatch. Restituisce il dettaglio per lo storico.
  */
 const dispatchOrder=(action:Extract<Action,{type:'order.dispatch'}>,auto?:{day?:string;load?:DispatchLoadInput}):string=>{
  const legacy=!auto&&context.legacyDispatch===true;
  const order=orderById(action.orderId);if(order.status!=='prepared')fail('Prepara l’ordine e segna pronto prima della partenza, anche per il residuo. Un ordine chiuso non può partire di nuovo.');
  // Correzioni v4.1 punto 4 (collaudo F1, difetto 2): il «da decidere» resta finché l'amministrazione risponde Sì o No.
  // Correzione 3 89f (difetto E/F del reparto): una pedana caricata dell'ordine nella rete del lotto non parte (FERMO).
  const stopExit=exitFermo(state,order.id);if(stopExit)fail(stopExit);
  const undecided=preparedBrokenOpen(order).filter(b=>b.decide);
  if(undecided.length)fail(`Cartone rotto da decidere (${brokenList(undecided)}): prima l’amministrazione risponde se il cliente lo vuole dopo e registra lo scarto, poi si registra la partenza.`);
  // Documento (flusso di Teo dell'11/12/2026): uscita nuova = il documento emesso in TeamSystem (order.ts), mai senza numero;
  // correzione = quello dell'uscita corretta; solo documentRef (pagine e prove di prima) = il riferimento libero, come prima.
  const docRes=dispatchDocument(state,order,action,nextShipmentNumber(order),legacy);const reference=docRes.reference;
  const prepared=order.prepared;
  const quantities=action.quantities??(prepared?prepared.lines.filter(l=>l.quantity>0).map(l=>({lotId:l.lotId,quantity:l.quantity})):order.lines.filter(line=>line.quantity>line.shipped).map(line=>({lotId:line.lotId,quantity:line.quantity-line.shipped})));array(quantities,'Spedizione',350);if(quantities.some(line=>!line||typeof line!=='object'))fail('Riga spedizione non valida.');if(new Set(quantities.map(line=>line.lotId)).size!==quantities.length)fail('La spedizione contiene lotti duplicati.');
  let note=optionalText(action.note,'Motivo della consegna parziale');
  // Correzione 4 89f (M-w del reparto): con la rete su tutte le pedane del lotto niente partenza «senza pedana» di quel lotto.
  const stopPaper=exitPaperFermo(state,order.id,quantities,orderShipments(order).find(sh=>sh.reference===reference)?.n??nextShipmentNumber(order));if(stopPaper)fail(stopPaper);
  for(const input of quantities){const line=order.lines.find(row=>row.lotId===input.lotId)??fail('Il lotto non appartiene all’ordine.');const quantity=number(input.quantity,'Quantità spedita',1);const lot=lotById(line.lotId);if(quantity>line.quantity-line.shipped)fail('La quantità supera il residuo dell’ordine.');
   if(prepared){const ready=prepared.lines.find(l=>l.lotId===input.lotId)??fail('Questo lotto non è nel pronto: annulla il pronto e rifallo.');if(!ready.quantity)fail('Questo lotto non è nel pronto: annulla il pronto e rifallo.');if(quantity>ready.quantity)fail('La quantità supera il pronto: annulla il pronto e rifallo.');}
   if(lot.expiry&&lot.expiry<today)fail(`Il lotto ${lot.code} è scaduto: non puoi spedirlo.`);if(lot.quantity-lot.blocked<quantity)fail('Giacenza insufficiente per la spedizione.');line.shipped+=quantity;move(lot,-quantity,'dispatch',auto?.day);}
  // B1: chiuso solo se tutte le righe con lotto sono partite e non resta niente da produrre.
  const partial=!order.lines.every(line=>line.shipped===line.quantity)||orderToProduceTotal(order)>0;
  const sent=new Map(quantities.map(q=>[q.lotId,q.quantity]));
  const lessThanPrepared=Boolean(prepared?.lines.some(l=>l.quantity>0&&(sent.get(l.lotId)??0)<l.quantity));
  if(lessThanPrepared&&!note)fail('Parte meno del pronto: indica il motivo della differenza fra pronto e partito.');
  // Regola I5: ogni partenza che lascia aperto l'ordine ha un motivo; uguale al pronto, lo scrive il server dalle righe ridotte.
  const autoNote=partial&&!note&&Boolean(prepared);
  // B2: se resta «da produrre», il motivo automatico lo dice («resto da produrre: PROVA-13 12»).
  if(autoNote&&prepared)note=[...prepared.lines.filter(l=>l.quantity<l.open).map(l=>{const lot=lotById(l.lotId);return `${productOf(lot).code} lotto ${lot.code}: ${preparedReasonText(l)} (${l.open-l.quantity})`;}),...(orderToProduceTotal(order)?[`resto da produrre: ${toProduceText(order,false)}`]:[])].join('; ');
  if(partial&&!note)fail('Consegna parziale: indica il motivo della differenza fra richiesto e partito.');
  const same=orderShipments(order).find(sh=>sh.reference===reference);const n=same?.n??nextShipmentNumber(order);
  // Pedane, EPAL, mezzo e autista: una volta per documento, mai sulle correzioni (niente temperature dal 11/12/2026).
  // Giro 2 (punto 8): «consegniamo noi» parte solo con il mezzo (e l'ATP), anche dall'API; non le correzioni e i documenti condivisi.
  // F6: nello scarico al numero il carico è quello delle pedane confermate di quest'ordine, anche su un documento condiviso
  // (revisione del reparto #78, difetto 5: ogni ordine registra le sue pedane e le sue EPAL, una volta sola).
  const loadIn=auto?auto.load:action.load;const noLoad=loadIn===undefined||loadIn===null;
  if(noLoad&&!legacy&&order.delivery==='noi'&&!same&&!docRes.sharedWith)fail('Scegli il mezzo che parte.','vehicle-missing');
  const load=!noLoad?dispatchLoad(state,order,loadIn,docRes,same?n:undefined,today,Boolean(auto)):undefined;
  // Collaudo A+B (difetto 1): partenza a mano con pedane o mezzo diversi da quelli confermati al carico = avviso nello storico.
  const confirmedLoad=prepared?.loads?.at(-1);
  const loadWarn=!auto&&load&&confirmedLoad?confirmedLoadWarning(state,{pallets:confirmedLoad.pallets.length,...(confirmedLoad.vehicleId?{vehicleId:confirmedLoad.vehicleId}:{})},load.pallets,load.vehicleId):'';
  order.status=partial?'partial':'dispatched';if(!partial)order.closedAt=now;order.documentRef=reference;
  order.documents.push({reference,at:now,quantities,...(note?{note}:{}),...(autoNote&&note?{autoNote:true}:{}),n,...(prepared?{prepared:{...prepared,n}}:{}),...(docRes.doc?{doc:docRes.doc}:{}),...(load?{load}:{}),...(docRes.ts&&autoUnloadOn(state)?{tsRef:docRes.ts.ref}:{})});delete order.prepared;
  // Collaudo 8, giro 2: gli ordini dello stesso passaggio non ancora partiti sanno quale uscita è partita con il documento.
  if(docRes.ts&&!same)for(const id of docRes.ts.orders??[]){const o=state.orders.find(x=>x.id===id);if(o?.ts?.ref===docRes.ts.ref)o.ts={...o.ts,departed:[...(o.ts.departed??[]),`${order.id}|${n}`]};}
  const carichi=dispatchEffects(state,order,docRes,load,quantities,today);
  // Giro 1 (punto 3): partenza diversa dal documento (o correzione dell'uscita) con un numero di TeamSystem: promemoria che resta.
  if(docRes.doc?.number){
   const docName=tsDocName({kind:docRes.doc.kind,number:docRes.doc.number,date:docRes.doc.date});
   const lotText=(lotId:string)=>{const lot=state.lots.find(l=>l.id===lotId);return lot?`${productOf(lot).code} lotto ${lot.code}`:'lotto';};
   if(same)addFix('partito-diverso',`Correzione dell’uscita ${n} ${docRes.doc.kind==='DDT'?'del':'della'} ${docName}: partiti ${quantities.map(q=>`${lotText(q.lotId)} × ${q.quantity}`).join('; ')} in più o diversi. Correggi il documento in TeamSystem.`,order);
   else if(prepared){
    const ready=new Map(prepared.lines.filter(l=>l.quantity>0).map(l=>[l.lotId,l.quantity]));
    const diff=[...new Set([...sent.keys(),...ready.keys()])].filter(x=>(sent.get(x)??0)!==(ready.get(x)??0)).map(x=>`${lotText(x)}: ${sent.get(x)??0} invece di ${ready.get(x)??0}`);
    if(diff.length)addFix('partito-diverso',`Partito diverso ${docRes.doc.kind==='DDT'?'dal':'dalla'} ${docName} (${diff.join('; ')}): correggi il documento in TeamSystem.`,order);
   }
  }
  // S2 (revisione del reparto, 14/12): la partenza non si blocca, ma una riga ancora «ha preso un altro lotto» resta in
  // «Da correggere»: è uscito il lotto proposto, che forse non è quello partito davvero.
  const unconfirmed=(prepared?.lines??[]).filter(l=>l.altLot===true&&l.quantity>0&&(sent.get(l.lotId)??0)>0);
  for(const l of unconfirmed){const lot=lotById(l.lotId);addFix('partito-diverso',`Partito con il lotto da confermare: nel pronto dell’uscita ${n} la riga del lotto ${lot.code} (${productOf(lot).code}) era segnata «Il magazziniere ha preso un altro lotto» e il lotto preso davvero non è stato registrato. Il gestionale ha scaricato il lotto ${lot.code}: controlla con il magazzino quale lotto è partito davvero; se è partito un altro lotto usa «Lotto partito diverso» e correggi il documento in TeamSystem.`,order);}
  const unconfirmedText=unconfirmed.length?` Lotto da confermare: ${unconfirmed.map(l=>lotById(l.lotId).code).join(', ')} (riga «ha preso un altro lotto» non registrata), voce in «Da correggere in TeamSystem».`:'';
  // PEDANE (P6, caso 25): le pedane in uscita dell'ordine sono partite; il lotto è sceso qui sopra, come oggi.
  // Revisione PR #89 (A1): partono solo le pedane che i cartoni del documento coprono, lotto per lotto; le altre restano in
  // uscita con una nota qui e un avviso in «Pedane da sistemare» (tests/rev89-r1-uscita.test.ts).
  const palletNotes:string[]=[];
  if(state.palletCfg?.on===true)palletsDispatched(state,order.id,today,quantities,n,palletNotes);
  return `Ordine ${order.customer}: uscita ${n}${same?` (correzione dell’uscita ${n})`:''} ${partial?'parziale':'completa'}, documento ${reference}. Giacenza aggiornata una sola volta.${note?` Motivo: ${note}.`:''}${carichi}${loadWarn?` ${loadWarn}`:''}${unconfirmedText}${palletNotes.length?` Pedane: ${palletNotes.join('; ')}.`:''}`;
 };
 if(action.type==='production.deviceClose'&&!context.device)fail('Chiusura da dispositivo consentita solo al ponte autenticato.');
 if(context.device&&action.type!=='production.deviceClose')fail('Il dispositivo può registrare soltanto la chiusura della lavorazione.');
 switch(action.type){
 case 'product.add':{
  if(state.products.length>=350)fail('Il catalogo pilota prevede fino a 350 articoli.');const input=normalizeProduct(action.product,undefined,{legacy:!tsPricesOn(state)});
  if(state.products.some(row=>row.code===input.code))fail('Questo codice articolo esiste già.');
  const product:Product={id:id(),...input};state.products.push(product);detail=`Articolo ${product.code} · ${product.name} creato.`;break;
 }
 case 'product.update':{
  const previous=state.products.find(product=>product.id===action.productId)??fail('Articolo non trovato.');
  const input=normalizeProduct(action.product,previous,{legacy:!tsPricesOn(state)});
  if(state.products.some(product=>product.id!==previous.id&&product.code===input.code))fail('Questo codice articolo esiste già.');
  assertProductUpdateAllowed(state,previous,input);
  Object.assign(previous,input);detail=`Articolo ${previous.code} · ${previous.name} aggiornato. Giacenze, riferimenti e lavorazioni conservati.`;break;
 }
 case 'product.import':{
  if(action.mode!=='skip'&&action.mode!=='update')fail('Modalità di importazione non valida.');
  array(action.products,'Importazione articoli',350);
  const seen=new Set<string>();
  const products=action.products.map((product,index)=>{
   try{
    if(!product||typeof product!=='object'||Array.isArray(product))fail('Dati articolo mancanti o non validi.');
    const code=text(product.code,'Codice articolo',80).toUpperCase();
    if(seen.has(code))fail(`Codice ${code} duplicato nel file: ogni articolo deve comparire una sola volta.`);
    seen.add(code);
    // Il modello Excel porta anche i listini 1-8 (piano B del giudice listino): è un'importazione, quindi può cambiarli.
    const previous=state.products.find(existing=>existing.code===code);
    if(!tsPricesOn(state))return normalizeProduct(product,previous,{legacy:true});
    const input=normalizeProduct(product,previous,{prices:true});
    if(pricesChanged(previous,input))input.pricesAt=today;
    return input;
   }catch(error){if(error instanceof DomainError)fail(`Riga ${index+1}: ${error.message}`);throw error;}
  });
  const newCount=products.filter(product=>!state.products.some(existing=>existing.code===product.code)).length;
  if(state.products.length+newCount>350)fail('Il catalogo pilota prevede fino a 350 articoli. Nessuna riga è stata importata.');
  let added=0,updated=0,skipped=0;
  for(const input of products){
   const previous=state.products.find(product=>product.code===input.code);
   if(!previous){state.products.push({id:id(),...input});added++;}
   else if(action.mode==='skip'){skipped++;}
   else{assertProductUpdateAllowed(state,previous,input);Object.assign(previous,input);updated++;}
  }
  detail=`Importazione catalogo: ${added} aggiunti, ${updated} aggiornati, ${skipped} già presenti e ignorati. Giacenze e riferimenti conservati.`;break;
 }
 case 'catalog.prices':{
  if(!tsPricesOn(state))fail(TS_PRICES_OFF);
  // Listino (PR G, R3 e R9 del giudice listino): arriva dall'anteprima dell'importazione, tutto o niente. Cambia solo
  // listini, IVA e unità di TeamSystem; un'unità di misura diversa blocca (un prezzo al pezzo non è un prezzo al cartone).
  const updatedAt=date(action.updatedAt,'Data del listino');if(updatedAt>today)fail('Data del listino: non può essere dopo oggi.');
  const list=<T,>(value:T[]|undefined|null,name:string):T[]=>{if(value===undefined||value===null)return [];if(!Array.isArray(value)||value.length>350)fail(`${name}: al massimo 350 righe.`);return value;};
  const rows=list(action.rows,'Righe del listino');const create=list(action.create,'Articoli nuovi del listino');
  if(!rows.length&&!create.length)fail('Nessun prezzo da salvare.');
  const unitDiffers=(code:string,file:string,ours:string)=>fail(`Articolo ${code}: unità di misura diversa (${file} nel file, ${ours} nel gestionale). Il prezzo non si importa: sistema l’articolo e riprova.`);
  const seen=new Set<string>();const touched:string[]=[];const created:string[]=[];
  for(const [index,row] of rows.entries()){
   if(!row||typeof row!=='object'||Array.isArray(row))fail(`Riga ${index+1} del listino: dati non validi.`);
   if(Object.keys(row).some(k=>!['productId','lists','vatRate','tsUnit'].includes(k)))fail(`Riga ${index+1} del listino: il listino non cambia nome, codice e pezzi per cartone degli articoli (si cambiano dalla scheda dell’articolo).`);
   const product=state.products.find(p=>p.id===row.productId)??fail(`Riga ${index+1} del listino: articolo non trovato.`);
   if(seen.has(product.id))fail(`Articolo ${product.code} due volte nel listino: ogni articolo una volta sola.`);seen.add(product.id);
   if(typeof row.tsUnit!=='string'||!row.tsUnit.trim())fail(`Articolo ${product.code}: manca l’unità di misura di TeamSystem, senza non si può controllare il prezzo.`);
   try{
    const unit=tsUnitValue(row.tsUnit)!;
    if(!sameUnit(product.tsUnit??product.unit,unit))unitDiffers(product.code,unit,product.tsUnit??product.unit);
    if(row.lists===undefined||row.lists===null)fail('Listini: dati non validi.');
    Object.assign(product,productPriceFields({priceLists:row.lists,vatRate:row.vatRate,tsUnit:unit} as ProductInput,product,true),{pricesAt:updatedAt});
   }catch(e){if(e instanceof DomainError&&!e.message.startsWith('Articolo '))fail(`Articolo ${product.code}: ${e.message}`);throw e;}
   touched.push(product.code);
  }
  for(const [index,raw] of create.entries()){
   try{
    const input=normalizeProduct(raw,undefined,{prices:true});
    if(state.products.some(p=>p.code===input.code))fail(`il codice ${input.code} esiste già: aggiorna il suo prezzo invece di crearlo.`);
    const tsUnit=input.tsUnit??fail('manca l’unità di misura di TeamSystem.');
    if(!sameUnit(input.unit,tsUnit))unitDiffers(input.code,tsUnit,input.unit);
    if(state.products.length>=350)fail('il catalogo pilota prevede fino a 350 articoli.');
    state.products.push({id:id(),...input,pricesAt:updatedAt});created.push(input.code);
   }catch(e){if(e instanceof DomainError&&!e.message.startsWith('Articolo '))fail(`Articolo nuovo ${index+1}: ${e.message}`);throw e;}
  }
  state.priceListUpdatedAt=updatedAt;
  // Righe rimaste fuori (UM diversa, codice mancante o doppio, prezzo non leggibile): l'elenco nuovo sostituisce il vecchio.
  const toFix=priceToFixRows(action.toFix??[]);
  if(toFix.length)state.priceListToFix={at:updatedAt,rows:toFix};else delete state.priceListToFix;
  // Storico senza importi (lo legge anche il laboratorio): solo quanti e quali articoli.
  const codes=[...touched,...created];
  detail=`Listino aggiornato al ${updatedAt.split('-').reverse().join('/')}: ${touched.length===1?'1 articolo':`${touched.length} articoli`} con prezzi aggiornati${created.length?`, ${created.length===1?'1 articolo nuovo':`${created.length} articoli nuovi`}`:''}. Nome, codice e pezzi per cartone non cambiano. Articoli: ${codes.slice(0,30).join(', ')}${codes.length>30?` e altri ${codes.length-30}`:''}.`;break;
 }
 case 'lot.receive':
 case 'lot.return':{
  const l=action.lot??fail('Dati lotto mancanti.');const p=state.products.find(p=>p.id===l.productId)??fail('Articolo non trovato.');const expiry=date(l.expiry,'Scadenza',p.kind==='packaging');
  const isReturn=action.type==='lot.return';
  const reason=isReturn?text(action.reason,'Motivo del reso',300):'';const reference=isReturn?text(action.reference,'Riferimento del reso',120):'';
  const code=text(l.code,'Codice lotto',80);const quantity=number(l.quantity,'Quantità',1);
  // Giro 3 e 4: un reso che nomina un DDT o una fattura non conta due volte la stessa merce. Il conto per lotto sta
  // sull'uscita (returned), con l'ordine: resi e consegna non riuscita insieme non superano i cartoni partiti.
  // Un numero mai emesso o scritto con lettere si rifiuta; un documento archiviato torna con archiveNeeds.
  let returnDoc:string|undefined;let shippedArea:string|undefined;let returnWant:{kind:DocKind;number:string}|undefined;
  if(isReturn){
   const typo=docRefTypo(reference);
   if(typo)fail(`«${typo}»: nel numero del documento ci sono lettere attaccate alle cifre. Controlla il numero (per esempio «${typo.replace(/[0-9][0-9A-Za-z]*$/,t=>t.replace(/[Oo]/g,'0').replace(/[Il]/g,'1').replace(/[^0-9]/g,''))}»).`);
   const want=refDoc(reference);
   if(want){
    const name=docName(want);const Name=name[0].toUpperCase()+name.slice(1);
    const all=sentExits(state,want);
    if(!all.length){
     const issued=state.orders.some(o=>o.ts?.number&&o.ts.date&&o.ts.kind===want.kind&&normalizeDocNumber(o.ts.number)===want.number&&(!want.year||o.ts.date.startsWith(want.year)));
     if(issued)fail(`${Name} è emesso ma la merce non risulta partita: controlla il numero.`);
     const years=want.year?[want.year]:[today.slice(0,4),String(Number(today.slice(0,4))-1)];
     // S1 (revisione del reparto): numero tolto da un'uscita con una correzione, non di un ordine archiviato.
     const moved=years.map(y=>state.docWhere?.[`${docSeriesKey(want.kind,y)}|${want.number}`]).find(Boolean);
     if(moved)fail(`${Name} non è più su nessuna uscita: ${moved}. Scrivi il documento con cui è partita la merce.`);
     // Collaudo 8: può essere anche di un ordine annullato dopo l'emissione (la merce non è partita).
     if(years.some(y=>state.docIndex?.[docSeriesKey(want.kind,y)]?.includes(want.number)))fail(`${Name} è di un ordine archiviato che non si è potuto ricaricare, oppure di un ordine annullato (merce mai partita): controlla il numero e riprova; se si ripete avvisa chi segue il gestionale.`);
     fail(`${Name} non risulta: controlla il numero.`);
    }
    const isLot=(lotId:string)=>{const x=state.lots.find(l=>l.id===lotId);return Boolean(x&&x.productId===p.id&&x.code===code);};
    const withLot=all.filter(ex=>[...ex.sums.keys()].some(isLot));
    if(!withLot.length)fail(`Il lotto ${code} non è partito con ${name}: controlla lotto e riferimento.`);
    const years=[...new Set(withLot.map(ex=>ex.year))].sort();
    if(!want.year&&years.length>1)fail(`${Name} c’è nel ${years.join(' e nel ')} con il lotto ${code}: scrivi anche la data, per esempio «${want.kind} ${want.number} del ${dmy(withLot[0].date)}».`);
    // F7: un'uscita con «Non parte più» non è partita: niente reso con quel documento.
    const exits=withLot.filter(ex=>ex.year===years[0]&&!ex.first.notLeft);
    if(!exits.length)fail(`Con ${name} la merce del lotto ${code} non è partita («Non parte più»): niente reso.`);
    let out=0,back=0,failedLot=false;
    for(const ex of exits)for(const [lotId,q] of ex.sums){if(!isLot(lotId))continue;out+=q;back+=returnedOf(ex.first,lotId);if(ex.first.failed)failedLot=true;shippedArea??=state.lots.find(l=>l.id===lotId)!.area;}
    if(back+quantity>out){
     if(failedLot&&back>=out)fail(`Per ${name} è già registrata la consegna non riuscita: il lotto ${code} è già in quarantena.`);
     fail(`Con ${name} sono partiti ${out} ${p.unit} del lotto ${code}${back?` e ne sono già tornati ${back}`:''}: il reso non può superarli. Controlla quantità, lotto e riferimento.`);
    }
    let left=quantity;
    for(const ex of exits)for(const [lotId,q] of ex.sums){if(!left||!isLot(lotId))continue;const take=Math.min(left,q-returnedOf(ex.first,lotId));if(take>0){setReturned(ex.first,lotId,returnedOf(ex.first,lotId)+take);left-=take;}}
    returnDoc=`${want.kind}|${want.number}|${years[0]}`;returnWant=want;
   }
  }
  // Giro 3: il reso sta in una delle aree che ci sono; di base quella del lotto di partenza (o della merce buona dello stesso lotto).
  const areaGiven=typeof l.area==='string'&&l.area.trim()!=='';
  const areaIn=isReturn&&!areaGiven?(shippedArea??state.lots.find(x=>x.productId===p.id&&x.code===code&&!x.returnRef)?.area??fail(`Scegli l’area del reso: il lotto ${code} non è in magazzino.`)):text(l.area,'Area',60);
  const lot:Lot={id:id(),productId:p.id,code,expiry,area:ensureArea(state,areaIn),quantity:0,blocked:0};
  if(state.lots.some(row=>row.productId===lot.productId&&row.code===lot.code&&row.expiry!==lot.expiry))fail('Questo lotto è già presente con una scadenza diversa. Verifica i dati.');
  const running=activeSession(state);if(running&&running.productId===lot.productId&&running.lotCode===lot.code&&running.expiry!==lot.expiry)fail(`Il lotto ${lot.code} è in produzione con scadenza ${running.expiry}: usa la stessa scadenza.`);
  // Un lotto ha una sola scadenza anche rispetto alle lavorazioni già chiuse (per esempio con il carico spento).
  const produced=state.sessions.find(s=>s.productId===lot.productId&&s.lotCode===lot.code&&s.expiry!==lot.expiry);if(produced)fail(`Il lotto ${lot.code} è stato prodotto con scadenza ${produced.expiry}: usa la stessa scadenza.`);
  // Giro 3: il reso è sempre un record nuovo, tutto bloccato; la merce buona si unisce solo a merce buona.
  const target=isReturn?(state.lots.push(lot),lot):state.lots.find(row=>row.productId===lot.productId&&row.code===lot.code&&row.area===lot.area&&!row.returnRef)??(state.lots.push(lot),lot);
  number(target.quantity+quantity,'Giacenza');move(target,quantity,isReturn?'return':'receive');
  if(isReturn){target.blocked=quantity;target.returnRef=reference;target.returnQty=quantity;if(returnDoc)target.returnDoc=returnDoc;}p.inUse=true;
  // Giro 1 (punto 3) e 4: un reso con un documento ricorda la nota di credito all'amministrazione, una voce per documento.
  if(returnDoc&&returnWant)docFix(returnDoc,returnWant);
  detail=isReturn?`Reso da controllare: ${quantity} ${p.unit} · ${p.code} · lotto ${target.code} · ${target.area}, in quarantena: bloccato fino alla verifica. Motivo: ${reason}. Riferimento: ${reference}.`:`Carico manuale: ${quantity} ${p.unit} · ${p.code} · lotto ${target.code} · ${target.area}.`;break;
 }
 case 'inventory.import':{
  // Inventario iniziale da Excel: una sola operazione, tutte le righe o nessuna, con movimenti espliciti di carico.
  const file=text(action.file,'Nome del file',160);const responsible=text(action.responsible,'Responsabile',100);
  if(action.counted!==true)fail('Conferma di aver contato i cartoni reali prima di caricare l’inventario.');
  const plan=planInventoryImport(state,action.rows,today);
  if(plan.errors){const bad=plan.rows.filter(r=>r.errors.length);fail(`Inventario non caricato: ${bad.length===1?'1 riga da correggere':`${bad.length} righe da correggere`}. ${bad.slice(0,5).map(r=>`Riga ${r.row}: ${r.errors.join(' ')}`).join(' ')}${bad.length>5?` ${bad.length-5===1?'Altra 1 riga.':`Altre ${bad.length-5} righe.`}`:''}`);}
  if(plan.alreadyLoaded)fail(inventoryAlreadyLoadedText(plan.alreadyLoaded));
  const rows=plan.rows.filter(r=>r.load);
  if(!rows.length)fail(`Nessuna riga da caricare: ${inventorySkipReasons(plan)}.`);
  for(const r of rows){
   const p=state.products.find(x=>x.id===r.productId)!;const area=ensureArea(state,r.area);
   const target=state.lots.find(l=>l.productId===p.id&&l.code===r.lot&&l.area===area&&!l.returnRef)??(()=>{const lot:Lot={id:id(),productId:p.id,code:r.lot,expiry:r.expiry,area,quantity:0,blocked:0};state.lots.push(lot);return lot;})();
   number(target.quantity+r.quantity,'Giacenza');move(target,r.quantity,'receive');p.inUse=true;
  }
  state.inventoryImports=[...(state.inventoryImports??[]),{id:id(),at:now,file,fingerprint:plan.fingerprint,rows:rows.length,...(plan.skipped?{skipped:plan.skipped}:{}),...(plan.skippedPresent?{skippedPresent:plan.skippedPresent}:{}),...(plan.skippedCovered?{skippedCovered:plan.skippedCovered}:{}),...(plan.skippedExpired?{skippedExpired:plan.skippedExpired}:{}),responsible,...(context.actor?{actor:context.actor}:{})}].slice(-INVENTORY_IMPORTS_KEPT);
  // Articolo e lotto di ogni riga valida, caricata o no: un inventario dopo lo avvisa anche se il lotto è a zero.
  // Non le righe scadute: non sono mai entrate in magazzino, quindi non c'è niente da contare due volte.
  // Una chiave ripresa va in fondo, così il limite toglie per prime le più vecchie; se ne toglie, l'anteprima lo dice.
  const covered=state.inventoryCovered??[];const keys=new Set(plan.rows.filter(r=>r.productId&&r.skip!=='scaduta').map(r=>coveredKey(r.productId!,r.lot)));
  const all=[...covered.filter(k=>!keys.has(k)),...keys];
  if(all.length>INVENTORY_COVERED_MAX)state.inventoryCoveredTrimmed=true;
  state.inventoryCovered=all.slice(-INVENTORY_COVERED_MAX);
  // Lo storico tiene tutto: righe caricate e non caricate, con le note. Se è lungo va su più righe (splitAuditDetail).
  const line=(r:InventoryRowPlan)=>`${r.code} lotto ${r.lot} scad. ${r.expiry?labelExpiryText(r.expiry):'—'} × ${r.quantity} in ${r.area}${r.note?` [nota: ${r.note}]`:''}`;
  const skipped=plan.rows.filter(r=>!r.load);
  const why=(r:InventoryRowPlan)=>r.skip==='presente'?'lotto presente con giacenza':r.skip==='inventariato'?'lotto già in un inventario':'scaduto: non caricato';
  detail=`Inventario iniziale dal file «${file}»: ${rows.length===1?'1 riga caricata':`${rows.length} righe caricate`} (${plan.byProduct.map(t=>`${t.code} ${t.quantity} ${t.unit}`).join(', ')}). Responsabile: ${responsible}. Cartoni contati dal vero: sì.${skipped.length?` ${skipped.length===1?'Non caricata 1 riga':`Non caricate ${skipped.length} righe`} (${inventorySkipReasons(plan)}).`:''}\nRighe caricate: ${rows.map(line).join('; ')}.${skipped.length?`\nRighe non caricate: ${skipped.map(r=>`${line(r)} — ${why(r)}`).join('; ')}.`:''}`;break;
 }
 case 'customer.add':{
  const customer=addCustomer(state,action.customer);detail=`Cliente ${customerSummary(customer)} creato.`;break;
 }
 case 'customer.update':{
  const customers=state.customers??[];
  const previous=customers.find(c=>c.id===action.customerId)??fail('Cliente non trovato.');
  // Una scheda di prima del listino non manda priceList: il listino salvato resta (null o '' lo toglie).
  const kept=action.customer&&typeof action.customer==='object'&&action.customer.priceList===undefined&&previous.priceList!==undefined?{...action.customer,priceList:previous.priceList}:action.customer;
  // Gli sconti di TeamSystem non sono nella scheda: se non arrivano restano quelli salvati (G2).
  const sent=kept&&typeof kept==='object'&&kept.discounts===undefined&&previous.discounts!==undefined?{...kept,discounts:previous.discounts}:kept;
  const input=normalizeCustomer(sent);
  if(customers.some(c=>c.id!==previous.id&&c.code===input.code))fail(`Il codice cliente ${input.code} esiste già.`);
  // Un indirizzo già salvato tiene il suo id (gli ordini potranno riferirsi a quello); uno nuovo ne riceve uno.
  const known=new Set(previous.addresses.map(a=>a.id));
  const addresses=input.addresses.map(a=>({...a,id:a.id&&known.has(a.id)?a.id:id()}));
  const changes=customerChanges(normalizeCustomer(previous),input);
  if(!changes.length)fail('Nessuna modifica da salvare: la scheda è uguale a quella salvata.');
  for(const key of Object.keys(previous) as (keyof Customer)[])if(key!=='id'&&key!=='active')delete previous[key];
  Object.assign(previous,input,{addresses});detail=`Cliente ${customerSummary(previous)} aggiornato: ${changes.join(', ')}.`;break;
 }
 case 'customer.prices':{
  if(!tsPricesOn(state))fail(TS_PRICES_OFF);
  // Listino (PR G, pezzo G2): dall'anteprima dell'importazione di TeamSystem, tutto o niente. Cambia solo listino e
  // sconti dei clienti già in anagrafica; nessun cliente nuovo, niente cancellato. Storico senza sconti né prezzi.
  const file=text(action.file,'Nome del file',160);
  const rows=Array.isArray(action.rows)?action.rows:fail('Listini dei clienti: dati non validi.');
  if(!rows.length)fail('Nessun cliente da aggiornare.');
  if(rows.length>CUSTOMERS_MAX)fail(`Listini dei clienti: al massimo ${CUSTOMERS_MAX} righe.`);
  const seen=new Set<string>();const changed:Customer[]=[];
  for(const [index,row] of rows.entries()){
   if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(k=>!['customerId','priceList','discounts'].includes(k)))fail(`Riga ${index+1}: si cambiano solo listino e sconti del cliente.`);
   const customer=(state.customers??[]).find(c=>c.id===row.customerId)??fail(`Riga ${index+1}: cliente non trovato.`);
   if(seen.has(customer.id))fail(`Cliente ${customer.code} due volte: ogni cliente una volta sola.`);seen.add(customer.id);
   try{
    const next=normalizeCustomer({...customer,delivery:customer.delivery??'',...(row.priceList!==undefined?{priceList:row.priceList}:{}),...(row.discounts!==undefined?{discounts:row.discounts}:{})});
    if(next.priceList===customer.priceList&&JSON.stringify(next.discounts??[])===JSON.stringify(customer.discounts??[]))continue;
    if(next.priceList===undefined)delete customer.priceList;else customer.priceList=next.priceList;
    if(next.discounts===undefined)delete customer.discounts;else customer.discounts=next.discounts;
    changed.push(customer);
   }catch(e){if(e instanceof DomainError)fail(`Cliente ${customer.code}: ${e.message}`);throw e;}
  }
  if(!changed.length)fail('Nessuna modifica: listini e sconti sono già uguali a quelli del file.');
  detail=`Listini dei clienti dal file «${file}»: ${changed.length===1?'1 cliente aggiornato':`${changed.length} clienti aggiornati`} (listino e sconti di TeamSystem). Clienti: ${changed.slice(0,30).map(c=>c.code).join(', ')}${changed.length>30?` e altri ${changed.length-30}`:''}.`;break;
 }
 case 'customer.active':{
  const customer=(state.customers??[]).find(c=>c.id===action.customerId)??fail('Cliente non trovato.');
  if(typeof action.active!=='boolean')fail('Stato del cliente non valido.');
  if(customer.active===action.active)fail(action.active?'Il cliente è già attivo.':'Il cliente è già disattivato.');
  customer.active=action.active;detail=`Cliente ${customerSummary(customer)} ${action.active?'riattivato':'disattivato: non compare più nei nuovi ordini, i dati restano'}.`;break;
 }
 case 'customer.import':{
  // Import dell'anagrafica: tutte le righe o nessuna, per codice; mai una cancellazione, mai una disattivazione.
  const file=text(action.file,'Nome del file',160);
  const plan=planCustomerImport(state,action.rows);
  if(plan.fileError)fail(plan.fileError);
  if(plan.errors){const bad=plan.rows.filter(r=>r.errors.length);fail(`Clienti non importati: ${bad.length===1?'1 riga da correggere':`${bad.length} righe da correggere`}. ${bad.slice(0,5).map(r=>`Riga ${r.row}: ${r.errors.join(' ')}`).join(' ')}${bad.length>5?` ${bad.length-5===1?'Altra 1 riga.':`Altre ${bad.length-5} righe.`}`:''}`);}
  if(!plan.added&&!plan.updated)fail('Nessun cliente da aggiungere o aggiornare: tutte le righe del file sono già uguali all’anagrafica.');
  const customers=state.customers??=[];
  for(const r of plan.rows){
   if(r.status==='nuovo'){const input=normalizeCustomer(r.next!);customers.push({id:id(),...input,addresses:input.addresses.map(a=>({...a,id:id()})),active:true});}
   else if(r.status==='aggiornato'){
    const previous=customers.find(c=>c.id===r.customerId)!;const input=normalizeCustomer(r.next!);
    const known=new Set(previous.addresses.map(a=>a.id));const addresses=input.addresses.map(a=>({...a,id:a.id&&known.has(a.id)?a.id:id()}));
    for(const key of Object.keys(previous) as (keyof Customer)[])if(key!=='id'&&key!=='active')delete previous[key];
    Object.assign(previous,input,{addresses});
   }
  }
  const added=plan.rows.filter(r=>r.status==='nuovo');const updated=plan.rows.filter(r=>r.status==='aggiornato');
  detail=`Import clienti dal file «${file}»: ${added.length===1?'1 nuovo':`${added.length} nuovi`}, ${updated.length===1?'1 aggiornato':`${updated.length} aggiornati`}, ${plan.unchanged===1?'1 già uguale':`${plan.unchanged} già uguali`}. Nessun cliente cancellato.${added.length?`\nNuovi: ${added.map(r=>customerSummary(r)).join('; ')}.`:''}${updated.length?`\nAggiornati: ${updated.map(r=>`${customerSummary(r)} (${r.changes.join(', ')})`).join('; ')}.`:''}`;break;
 }
 case 'lot.block':{
  const lot=lotById(action.lotId);const blocked=number(action.blocked,'Quantità bloccata');if(blocked>lot.quantity)fail('La quantità bloccata supera la giacenza del lotto.');
  // Giro 2 e 3: un reso in quarantena resta tutto bloccato; il reso buono torna merce buona con «Sposta», motivo e responsabile.
  if(lot.returnRef&&blocked<lot.blocked)fail('È un reso in quarantena: il blocco non si toglie. Se è buono serve «Esito del reso» (amministrazione), se no «Scarto».');
  // Decisione di Teo del 15/12/2026 («Annulla pronto e blocca»): una sola azione toglie il pronto agli ordini pronti con il
  // lotto (come «Annulla pronto», stesso storico) e blocca; tutto o niente. Mai con un documento già emesso (blockReadyOrders).
  let before='';
  if(action.unprepare!==undefined){
   const ids=action.unprepare;if(!Array.isArray(ids)||ids.length>50||ids.some(x=>typeof x!=='string'))fail('Ordini pronti da annullare non validi.');
   if(blocked<=lot.blocked)fail('«Annulla pronto e blocca» serve per bloccare: scrivi una quantità bloccata più alta di quella di adesso.');
   const ready=blockReadyOrders(state,lot.id);if(ready.stop)fail(ready.stop);
   if(!ready.orders.length)fail(`Il lotto ${lot.code} non è più in ordini pronti: chiudi la finestra e blocca di nuovo.`);
   // Collaudo del 15/12/2026: se il blocco sta nella parte non pronta del lotto, il pronto non si toglie.
   const limit=blockReadyLimit(state,lot.id);
   if(blocked<=limit)fail(`Non serve annullare il pronto: bloccando ${blocked} ${unitOf(lot.productId)} la merce degli ordini pronti non si tocca (si arriva fino a ${limit} senza toccarla). Premi «Conferma e salva».`);
   const want=new Set(ready.orders.map(o=>o.id));
   if(ids.length!==want.size||ids.some(x=>!want.has(x)))fail(`Gli ordini pronti con il lotto ${lot.code} sono cambiati: chiudi la finestra e riaprila.`);
   const reason=`blocco del lotto ${lot.code} («Annulla pronto e blocca»)`;
   before=ready.orders.map(r=>{const o=orderById(r.id);return unprepareOrder(o,reason,o.prepared?.n??nextShipmentNumber(o));}).join('\n')+'\n';
  }
  // D2b: la merce prenotata che si blocca torna «da produrre» negli ordini non pronti.
  release(lot,blocked-(lot.quantity-reservedOf(lot)),true);lot.blocked=blocked;detail=`${before}Lotto ${lot.code}: quantità bloccata impostata a ${blocked}.`;break;
 }
 case 'lot.transfer':{
  const lot=lotById(action.lotId);const quantity=number(action.quantity,'Quantità trasferita',1);const areaText=text(action.area,'Area di destinazione',60);
  const area=ensureArea(state,areaText);
  if(lot.returnRef){
   // Giro 4: «Sposta» non libera più un reso (il rilascio è lot.returnRelease, solo amministrazione). «Metti da parte»
   // lo porta in un'altra area e lo lascia in quarantena, su un record di reso nuovo con lo stesso riferimento.
   if(action.keepReturn!==true)fail('È un reso in quarantena: per liberarlo serve «Esito del reso» (amministrazione). Per spostarlo e lasciarlo in quarantena usa «Metti da parte».');
   if(area===lot.area)fail('Scegli un’area diversa da quella di partenza.');
   if(quantity>lot.blocked)fail('Puoi mettere da parte al massimo la quantità del reso.');
   const target:Lot={id:id(),productId:lot.productId,code:lot.code,expiry:lot.expiry,area,quantity:0,blocked:0,returnRef:lot.returnRef,returnQty:quantity,...(lot.returnDoc?{returnDoc:lot.returnDoc}:{})};
   state.lots.push(target);lot.blocked-=quantity;move(lot,-quantity,'transfer');move(target,quantity,'transfer');target.blocked=quantity;
   if(lot.returnQty!==undefined)lot.returnQty=Math.max(0,lot.returnQty-quantity);
   const p=productOf(lot);
   detail=`Reso messo da parte: ${quantity} ${p.unit} · ${p.code} · lotto ${lot.code} da ${lot.area} a ${area}, resta in quarantena. Reso: ${lot.returnRef}.`;break;
  }
  if(area===lot.area)fail('Scegli un’area diversa da quella di partenza.');
  if(quantity>lot.quantity-lot.blocked)fail('Puoi trasferire soltanto merce non bloccata.');
  const reservedMoved=quantity-free(lot);
  let target=state.lots.find(row=>row.productId===lot.productId&&row.code===lot.code&&row.expiry===lot.expiry&&row.area===area&&!row.returnRef);
  if(!target){target={id:id(),productId:lot.productId,code:lot.code,expiry:lot.expiry,area,quantity:0,blocked:0};state.lots.push(target);}
  move(lot,-quantity,'transfer');move(target,quantity,'transfer');moveReservation(lot,target,reservedMoved);detail=`Trasferimento lotto ${lot.code}: ${quantity} unità da ${lot.area} a ${area}.`;
  // Revisione PR #89 (M3): le pedane seguono il lotto trasferito per intero; una parte = avviso «conta».
  if(state.palletCfg?.on===true){const notes=palletsLotMoved(state,lot.id,target.id,lot.quantity<=0);if(notes.length)detail+=` ${notes.join('. ')}.`;}
  break;
 }
 case 'lot.returnRelease':{
  // Esito del reso «rientro» (giro 3; giro 4: azione a parte, solo amministrazione): la merce controllata torna merce
  // buona, con motivo e responsabile, su un record senza reso, anche nella stessa area del reso.
  const lot=lotById(action.lotId);if(!lot.returnRef)fail('Questo lotto non è un reso in quarantena.');
  const quantity=number(action.quantity,'Quantità buona',1);const area=ensureArea(state,text(action.area,'Area della merce buona',60));
  const reason=text(action.reason,'Motivo del rientro in cella',300);const responsible=text(action.responsible,'Responsabile',100);
  if(quantity>lot.blocked)fail('Puoi rimettere in cella al massimo la quantità bloccata del reso.');
  releaseReturn(lot,quantity,area);const p=productOf(lot);
  detail=`Esito del reso: rientro in cella. ${quantity} ${p.unit} · ${p.code} · lotto ${lot.code} da ${lot.area} a ${area}, ora libero. Reso: ${lot.returnRef}. Motivo: ${reason}. Responsabile: ${responsible}.`;break;
 }
 case 'lot.returnOutcome':{
  // Giro 4: una scelta per tutti i resi in quarantena dello stesso documento (returnDoc): tornano merce buona o si scartano.
  const key=typeof action.returnDoc==='string'?action.returnDoc:'';
  const list=key?state.lots.filter(l=>l.returnRef&&l.returnDoc===key&&l.blocked>0):[];
  if(!list.length)fail('Nessun reso in quarantena per questo documento: forse è già stato chiuso. Ricarica la pagina.');
  if(action.outcome!=='release'&&action.outcome!=='scrap')fail('Scegli l’esito: torna merce buona oppure scarto.');
  const reason=text(action.reason,action.outcome==='release'?'Motivo del rientro in cella':'Motivo dello scarto',300);const responsible=text(action.responsible,'Responsabile',100);
  const area=action.outcome==='release'&&typeof action.area==='string'&&action.area.trim()?ensureArea(state,text(action.area,'Area della merce buona',60)):undefined;
  const units=new Map<string,number>();const rows:string[]=[];
  for(const lot of list){
   const q=lot.blocked;const p=productOf(lot);const to=area??lot.area;
   if(action.outcome==='release')releaseReturn(lot,q,to);else{lot.blocked-=q;move(lot,-q,'scrap');}
   units.set(p.unit,(units.get(p.unit)??0)+q);rows.push(`${p.code} lotto ${lot.code} × ${q} ${action.outcome==='release'?(to===lot.area?`in ${to}`:`da ${lot.area} a ${to}`):`da ${lot.area}`}`);
  }
  const [kind,num]=key.split('|');const of=docName({kind:kind==='FA'?'FA':'DDT',number:num??''}).replace(/^il /,'del ').replace(/^la /,'della ');
  const total=[...units].map(([u,q])=>`${q} ${u}`).join(' + ');
  detail=`Esito del reso ${of}: ${action.outcome==='release'?'torna merce buona':'scarto'}, ${total} in ${rows.length} ${rows.length===1?'riga':'righe'}. ${rows.join('; ')}. Motivo: ${reason}. Responsabile: ${responsible}.`;break;
 }
 case 'lot.adjust':{
  // Giro 3: niente rettifica sui resi, né in più né in meno (una rettifica in più liberava merce della quarantena).
  const lot=lotById(action.lotId);if(lot.returnRef)fail(RETURN_LOCKED);if(!Number.isSafeInteger(action.delta)||action.delta===0||Math.abs(action.delta)>1_000_000_000)fail('La rettifica deve essere un numero intero diverso da zero.');const reason=text(action.reason,'Motivo della rettifica',300);const responsible=text(action.responsible,'Responsabile',100);
  if(lot.quantity+action.delta<lot.blocked)fail('La rettifica ridurrebbe la giacenza sotto la quantità bloccata.');
  // B13 «trovati meno»: con il rilascio la rettifica passa, salvo merce di un ordine pronto (B5).
  release(lot,lot.blocked+reservedOf(lot)-(lot.quantity+action.delta));move(lot,action.delta,'adjust');detail=`Rettifica lotto ${lot.code}: ${action.delta>0?'+':''}${action.delta}. Motivo: ${reason}. Responsabile: ${responsible}.`;break;
 }
 case 'lot.scrap':{
  const lot=lotById(action.lotId);const quantity=number(action.quantity,'Quantità scartata',1);const reason=text(action.reason,'Motivo dello scarto',300);const responsible=text(action.responsible,'Responsabile',100);
  const brokenText=action.brokenOf===undefined?'':scrapBroken(lot,quantity,action.brokenOf,action.fromBlocked);
  if(action.fromBlocked===true){if(quantity>lot.blocked)fail('Lo scarto supera la quantità bloccata del lotto.');lot.blocked-=quantity;}
  else if(action.fromBlocked===false){if(quantity>lot.quantity-lot.blocked)fail('Puoi scartare soltanto merce non bloccata, oppure scegli lo scarto dalla quantità bloccata.');release(lot,quantity-free(lot));}
  else fail('Indica se lo scarto riguarda merce bloccata.');
  move(lot,-quantity,'scrap');const p=productOf(lot);detail=`Scarto lotto ${lot.code}: −${quantity} ${p.unit} · ${p.code}${action.fromBlocked?' dalla quantità bloccata':''}. Motivo: ${reason}. Responsabile: ${responsible}.${brokenText}`;break;
 }
 case 'lot.consume':{
  const lot=lotById(action.lotId);if(lot.returnRef)fail(RETURN_LOCKED);const quantity=number(action.quantity,'Quantità consumata',1);const reason=text(action.reason,'Motivo del consumo',300);const responsible=text(action.responsible,'Responsabile',100);
  if(lot.expiry&&lot.expiry<today)fail(`Il lotto ${lot.code} è scaduto: registra uno scarto, non un consumo.`);
  if(quantity>lot.quantity-lot.blocked)fail('Puoi consumare soltanto merce non bloccata.');
  release(lot,quantity-free(lot));
  move(lot,-quantity,'consume');const p=productOf(lot);detail=`Consumo interno lotto ${lot.code}: −${quantity} ${p.unit} · ${p.code}. Motivo: ${reason}. Responsabile: ${responsible}.`;break;
 }
 case 'order.create':{
  const input=action.order??fail('Dati ordine mancanti.');array(input.lines,'Ordine',350);if(input.lines.some(line=>!line||typeof line!=='object'))fail('Riga ordine non valida.');
  // Product lines are turned into lot lines by FEFO; explicit lot lines are kept as they are.
  const byProduct=input.lines.filter((l):l is {productId:string;quantity:number}=>'productId' in l&&typeof l.productId==='string');
  if(new Set(byProduct.map(l=>l.productId)).size!==byProduct.length)fail('Ogni prodotto può comparire una sola volta nell’ordine: indica la quantità totale.');
  // Riporti (PR F, F15): con riporti in attesa del cliente la pagina dice cosa fare di TUTTI (prendi, lascia, annulla);
  // una pagina di prima non lo dice e si rifiuta, così il riporto non si perde. Quello che si prende si somma prima del FEFO.
  const waiting=typeof input.customerId==='string'?(state.carryovers??[]).filter(c=>c.customerId===input.customerId):[];
  const carryIn=input.carry as unknown;let taken:Carryover[]=[];let kept:Carryover[]=[];const dropped:{entry:Carryover;reason:string}[]=[];
  if(carryIn===undefined||carryIn===null){if(waiting.length)fail(CARRY_OLD_PAGE);}
  else{
   const c=carryIn as {take?:unknown;keep?:unknown;cancel?:unknown};
   if(typeof c!=='object'||!Array.isArray(c.take)||!Array.isArray(c.keep)||!Array.isArray(c.cancel)||(c.cancel as unknown[]).some(x=>!x||typeof x!=='object'))fail(CARRY_CHANGED);
   const cancel=c.cancel as {id?:unknown;reason?:unknown}[];const ids=[...(c.take as unknown[]),...(c.keep as unknown[]),...cancel.map(x=>x.id)];
   if(ids.some(x=>typeof x!=='string')||new Set(ids).size!==ids.length||ids.length!==waiting.length||!waiting.every(w=>ids.includes(w.id)))fail(CARRY_CHANGED);
   const byId=(x:unknown)=>waiting.find(w=>w.id===x)!;
   taken=(c.take as string[]).map(byId);kept=(c.keep as string[]).map(byId);
   for(const x of cancel)dropped.push({entry:byId(x.id),reason:text(x.reason,'Motivo dell’annullamento del riporto',300)});
  }
  const takenQty=new Map<string,number>();
  for(const t of taken){state.products.find(p=>p.id===t.productId)??fail('Articolo di un riporto non trovato.');takenQty.set(t.productId,(takenQty.get(t.productId)??0)+t.quantity);}
  const carryRest=input.carryRest===true;
  if(carryRest&&input.waitAll===true)fail('Scegli una sola strada: «Aspetta tutto» oppure «Parte subito e riporta il resto».');
  if(carryRest&&!state.carichi?.carryEnabled)fail(CARRY_OFF);
  const synthetic=new Set<object>();
  const linesIn=[...input.lines,...[...takenQty.keys()].filter(p=>!byProduct.some(l=>l.productId===p)).map(productId=>{const line={productId,quantity:0};synthetic.add(line);return line;})];
  // Data consigliata, facoltativa (Teo, 02/12/2026): con la data, i lotti assegnati scadono quel giorno o dopo.
  const suggested=input.date===undefined||input.date===''?undefined:date(input.date,'Data consigliata');
  const fefo:string[]=[];const expanded:{lotId:string;quantity:number}[]=[];const toProduce:OrderToProduce[]=[];const missingText:string[]=[];
  for(const line of linesIn){
   if('productId' in line&&typeof line.productId==='string'){
    const p=state.products.find(x=>x.id===line.productId)??fail('Articolo dell’ordine non trovato.');const quantity=(synthetic.has(line)?0:number(line.quantity,'Quantità richiesta',1))+(takenQty.get(p.id)??0);
    // Passo 2 (D1, Teo 02/12/2026): la parte che manca non blocca l'ordine, diventa «da produrre» senza lotto.
    const plan=allocateFefo(state,p.id,quantity,today,undefined,suggested);
    if(plan.missing){toProduce.push({productId:p.id,quantity:plan.missing});missingText.push(`${p.code} ${plan.missing} ${p.unit}${plan.excludedByDate?` (altri ${plan.excludedByDate} ${p.unit} scadono prima della data consigliata ${suggested!.split('-').reverse().join('/')})`:''}`);}
    expanded.push(...plan.lines);if(plan.lines.length)fefo.push(`${p.code} ${plan.lines.map(l=>`lotto ${lotById(l.lotId).code} × ${l.quantity}`).join(', ')}`);
   }else expanded.push(line as {lotId:string;quantity:number});
  }
  if(new Set(expanded.map(l=>l.lotId)).size!==expanded.length)fail('Ogni lotto può comparire una sola volta nell’ordine.');
  // E1 (Teo, 03/12/2026): con una parte da produrre la scelta è obbligatoria, senza valore proposto.
  if(toProduce.length&&!carryRest&&typeof input.waitAll!=='boolean')fail('Una parte dell’ordine è da produrre: scegli «Parte subito quello che c’è» oppure «Aspetta tutto».');
  const index=reservations();
  const lines=expanded.map(line=>{const lot=notReturn(lotById(line.lotId));const quantity=number(line.quantity,'Quantità richiesta',1);if(lot.expiry&&lot.expiry<today)fail(`Il lotto ${lot.code} è scaduto.`);if(suggested&&lot.expiry&&lot.expiry<suggested)fail(`Il lotto ${lot.code} scade prima della data consigliata ${suggested.split('-').reverse().join('/')}.`);if(quantity>lotAvailable(lot,index.get(lot.id)??0,today))fail(`Disponibilità insufficiente per il lotto ${lot.code}.`);return {lotId:lot.id,quantity,shipped:0};});
  // Pedane scelte nel configuratore (Teo, 11/12/2026): facoltative, controllate sulle righe nuove e sul da produrre.
  const pallets=input.pallets===undefined||input.pallets===null?undefined:checkOrderPallets(state,orderPalletNeed(state,{lines,toProduce:carryRest?[]:toProduce}),input.pallets);
  // Consegna o ritiro (obbligatorio per gli ordini nuovi). Con «noi» serve l'indirizzo: uno del cliente o scritto a mano.
  // Una pagina di prima della consegna o ritiro manda {customer, destination, date, lines} senza delivery: si rifiuta
  // dicendo di ricaricare (quella finestra non ha i pulsanti). Con delivery «noi», destination vale ancora come
  // indirizzo scritto a mano.
  if(input.delivery===undefined&&typeof input.destination==='string')fail('Pagina non aggiornata: ricarica la pagina (F5) e scegli consegna o ritiro.');
  const delivery:DeliveryMode=input.delivery==='noi'||input.delivery==='ritira'?input.delivery:fail('Indica se la merce la consegniamo noi o la ritira il cliente.');
  // Cliente: dall'anagrafica (customerId, solo attivo) oppure scritto a mano (customer, «cliente non in anagrafica»).
  // L'ordine tiene id, codice e nome del cliente com'erano all'ordine: si legge anche se poi il cliente cambia.
  let linked:Customer|undefined;
  if(input.customerId!==undefined){
   linked=(state.customers??[]).find(c=>c.id===input.customerId)??fail('Cliente dell’ordine non trovato nell’anagrafica.');
   if(!linked.active)fail(`Il cliente ${linked.code} · ${linked.name} è disattivato: riattivalo nella pagina Clienti prima di fare un ordine.`);
  }
  const customerName=linked?linked.name:text(input.customer,'Cliente');
  if(carryRest&&!linked)fail(CARRY_HAND);
  if(carryRest&&toProduce.length&&!lines.length)fail('L’ordine resterebbe vuoto: non c’è niente in cella. Scegli «Aspetta tutto».');
  if(carryRest&&toProduce.length&&(state.carryovers?.length??0)>=CARRYOVERS_MAX)fail(`Al massimo ${CARRYOVERS_MAX} riporti in attesa: annulla quelli che non servono più.`);
  let deliveryAddress:string|undefined;let deliveryAddressId:string|undefined;
  if(delivery==='noi'){
   if(input.deliveryAddressId!==undefined){
    const a=linked?.addresses.find(x=>x.id===input.deliveryAddressId)??fail('Indirizzo di consegna non trovato fra quelli del cliente.');
    deliveryAddress=a.address;deliveryAddressId=a.id;
   }else{
    const written=typeof input.deliveryAddress==='string'&&input.deliveryAddress.trim()?input.deliveryAddress:input.destination;
    deliveryAddress=text(written,'Indirizzo di consegna',ORDER_ADDRESS_MAX);
   }
  }else if(input.deliveryAddressId!==undefined||(typeof input.deliveryAddress==='string'&&input.deliveryAddress.trim()))fail('Ritira il cliente: l’ordine non ha un indirizzo di consegna.');
  // Rif. ordine del cliente (OdA, carichi dal 11/12/2026): facoltativo, stessi controlli di order.customerRef.
  const customerRef=input.customerRef===undefined||input.customerRef===null?undefined:customerRefInput(input.customerRef,today);
  const head={customer:customerName,...(linked?{customerId:linked.id,customerCode:linked.code}:{}),delivery,...(deliveryAddress?{deliveryAddress}:{}),...(deliveryAddressId?{deliveryAddressId}:{})};
  // Listino (PR G): prezzo congelato per articolo; una nuova importazione non lo cambia più.
  const productIds=[...new Set([...lines.map(l=>lotById(l.lotId).productId),...toProduce.map(t=>t.productId)])];
  const frozen=tsPricesOn(state)?freezeOrderPrices(state,linked,productIds):{missing:[],check:false};
  const order:Order={id:id(),...head,destination:delivery==='noi'?deliveryAddress!:DELIVERY_NAMES.ritira,...(suggested?{date:suggested}:{}),status:'reserved',lines,documents:[],...(toProduce.length?{toProduce,...(carryRest?{}:{waitAll:input.waitAll})}:{}),...(taken.length?{carried:taken.map(t=>({carryId:t.id,fromOrderId:t.fromOrderId,...(t.fromCustomerOrderNo?{fromCustomerOrderNo:t.fromCustomerOrderNo}:{}),fromDate:t.fromDate,productId:t.productId,quantity:t.quantity,times:t.times,...(t.price?{price:t.price}:{}),at:t.at}))}:{}),...(customerRef?{customerRef}:{}),...(pallets?{pallets}:{}),createdAt:now,...(frozen.prices?{prices:frozen.prices}:{}),...(frozen.priceDate?{priceDate:frozen.priceDate}:{})};state.orders.push(order);
  // Riporti presi o annullati escono dal deposito; «Parte subito e riporta il resto» mette da parte il da produrre, nello stesso evento.
  if(taken.length||dropped.length){const gone=new Set([...taken,...dropped.map(x=>x.entry)].map(x=>x.id));state.carryovers=state.carryovers!.filter(c=>!gone.has(c.id));if(!state.carryovers.length)delete state.carryovers;}
  const carriedOut=carryRest&&order.toProduce?[...order.toProduce].flatMap(x=>carryOut(order,x.productId,x.quantity)):[];
  const carryText=`${taken.length?` Aggiunti dai riporti: ${taken.map(t=>`${carryQtyText([t])} (dall’ordine del ${carryDay(t.fromDate)})`).join('; ')}.`:''}${kept.length?` Riporti lasciati in attesa: ${carryQtyText(kept)}.`:''}${dropped.length?` Riporti annullati: ${dropped.map(x=>`${carryQtyText([x.entry])} (motivo: ${x.reason})`).join('; ')}.`:''}${carriedOut.length?` Parte subito quello che c’è; messi da parte per il prossimo ordine del cliente: ${carryQtyText(carriedOut)}.`:''}`;
  // Storico senza importi: solo dove manca il prezzo o il listino è da controllare; con il catalogo ancora senza
  // nessun prezzo (listino mai importato) niente avviso, che sarebbe su ogni ordine. Solo con «Prezzo a TeamSystem»
  // acceso: spento, lo storico è quello di main (revisione del reparto 17/12; tests/prezzo-mancante-interruttore.test.ts).
  const catalogPriced=tsPricesOn(state)&&state.products.some(p=>Object.keys(productPriceLists(p)).length>0);
  const priceText=!catalogPriced?'':!linked?' Prezzo mancante: cliente non in anagrafica.':`${frozen.missing.length?` Prezzo mancante per: ${frozen.missing.join(', ')}.`:''}${frozen.check?` ${linked.priceList===undefined?'Cliente senza listino':'Listino del cliente senza prezzi'}: usato il listino predefinito, da controllare.`:''}`;
  const who=linked?`${linked.code} · ${linked.name}`:`${customerName} (cliente non in anagrafica)`;
  detail=`Ordine ${who} · ${orderDeliveryText(order)} · ${orderDateText(order)}: merce prenotata, giacenza fisica invariata.${fefo.length?` Lotti assegnati per scadenza più vicina: ${fefo.join('; ')}.`:''}${missingText.length&&!carriedOut.length?` Da produrre (senza lotto, non prenotato): ${missingText.join('; ')}. ${input.waitAll?'Il cliente aspetta tutto.':'Parte subito quello che c’è.'}`:''}${carryText}${customerRef?` Rif. ordine del cliente ${customerRefText(customerRef)}.`:''}${pallets?` Pedane scelte: ${orderPalletsText(state,pallets)}.`:''}${priceText}`;break;
 }
 case 'order.price':{
  if(!tsPricesOn(state))fail(TS_PRICES_OFF);
  // Listino (PR G, R9): a mano si cambia solo il prezzo di un ordine, con motivo, autore e ora. Mai dopo il passaggio a
  // TeamSystem: lì il documento è già partito con quel prezzo (la firma orderTsSig non cambia mai).
  const order=orderById(action.orderId);
  if(!activeOrder(order))fail('L’ordine è chiuso: il prezzo non si cambia.');
  if(order.ts)fail('Già passato a TeamSystem: cambia il prezzo lì.');
  const product=state.products.find(p=>p.id===action.productId)??fail('Articolo non trovato.');
  const inOrder=order.lines.some(l=>state.lots.find(x=>x.id===l.lotId)?.productId===product.id)||(order.toProduce??[]).some(t=>t.productId===product.id)||Boolean(order.prices?.[product.id]);
  if(!inOrder)fail(`L’articolo ${product.code} non è nell’ordine.`);
  const unit=price(action.unit,'Prezzo')??fail('Prezzo: scrivi il nuovo prezzo.');
  const reason=text(action.reason,'Motivo del cambio di prezzo',200);
  const before=order.prices?.[product.id];
  if(before&&before.unit===unit&&!before.discounts?.length)fail('Nessuna modifica: il prezzo è uguale a quello dell’ordine.');
  const vat=before?.vat??(typeof product.vatRate==='number'?product.vatRate:undefined);
  (order.prices??={})[product.id]={unit,...(before?.list!==undefined?{list:before.list}:{}),...(vat!==undefined?{vat}:{}),source:'manuale',...(context.actor?{by:context.actor}:{}),at:now,reason};
  detail=`Prezzo dell’articolo ${product.code} cambiato a mano nell’ordine di ${order.customer}. Motivo: ${reason}.`;break;
 }
 case 'order.carry':{
  // Riporto al prossimo ordine (PR F, F15; fatti fissi di Teo del 14/12): solo la parte da produrre di un ordine senza pronto
  // e senza documenti, cliente dell'anagrafica, interruttore acceso; l'ordine non resta vuoto. Solo amministrazione.
  const order=orderById(action.orderId);
  if(!activeOrder(order))fail('L’ordine è chiuso: niente da riportare.');
  if(!state.carichi?.carryEnabled)fail(CARRY_OFF);
  if(order.status==='prepared')fail('È già pronto: il riporto si sceglie quando arriva l’ordine, prima del pronto.');
  if(order.documents.length)fail('Una parte è già partita: il resto parte con un’altra uscita, non si riporta.');
  if(order.ts)fail('Già passato a TeamSystem: il riporto si sceglie prima del passaggio.');
  if(!order.customerId)fail(CARRY_HAND);
  const customer=(state.customers??[]).find(c=>c.id===order.customerId)??fail(CARRY_HAND);
  if(!customer.active)fail(`Il cliente ${customer.code} · ${customer.name} è disattivato: riattivalo prima di riportare.`);
  const product=state.products.find(p=>p.id===action.productId)??fail('Articolo non trovato.');
  const part=(order.toProduce??[]).find(x=>x.productId===product.id)??fail(`Si riporta solo la parte da produrre: ${product.code} in questo ordine non ha merce da produrre.`);
  const quantity=number(action.quantity,'Quantità da riportare',1);
  if(quantity>part.quantity)fail(`Puoi riportare al massimo ${part.quantity} ${product.unit} di ${product.code}: il resto ha già il lotto.`);
  if(!openOrderLines(order).length&&orderToProduceTotal(order)===quantity)fail('L’ordine resterebbe vuoto: se il cliente non vuole niente adesso, annulla l’ordine.');
  if((state.carryovers?.length??0)>=CARRYOVERS_MAX)fail(`Al massimo ${CARRYOVERS_MAX} riporti in attesa: annulla quelli che non servono più.`);
  const out=carryOut(order,product.id,quantity);
  detail=`Ordine ${customer.code} · ${customer.name}: messi da parte per il prossimo ordine del cliente: ${carryQtyText(out)}. Escono da questo ordine e dal suo documento.${palletsAfterCarry(order)}`;break;
 }
 case 'carryover.cancel':{
  const list=state.carryovers??[];
  const entry=list.find(c=>c.id===action.carryoverId)??fail('Riporto non trovato: forse è già entrato in un ordine. Ricarica la pagina.');
  const reason=text(action.reason,'Motivo dell’annullamento del riporto',300);
  state.carryovers=list.filter(c=>c!==entry);if(!state.carryovers.length)delete state.carryovers;
  const customer=(state.customers??[]).find(c=>c.id===entry.customerId);
  detail=`Riporto annullato: ${customer?`${customer.code} · ${customer.name}`:'cliente'} · ${carryQtyText([entry])} (dall’ordine del ${carryDay(entry.fromDate)}). Motivo: ${reason}.`;break;
 }
 case 'order.pallets':{
  // Configuratore delle pedane (Teo, 11/12/2026): null = di nuovo automatiche. Nessun movimento, prenotazioni e foglio invariati.
  const order=orderById(action.orderId);
  if(!activeOrder(order))fail('L\'ordine è chiuso: le pedane non si cambiano.');
  if(action.pallets===null){
   if(!order.pallets)fail('Nessuna modifica: le pedane sono uguali a quelle salvate.');
   delete order.pallets;detail=`Ordine ${order.customer}: pedane di nuovo in automatico.`;break;
  }
  const pallets=checkOrderPallets(state,orderPalletNeed(state,order),action.pallets);
  if(order.pallets&&JSON.stringify(order.pallets)===JSON.stringify(pallets))fail('Nessuna modifica: le pedane sono uguali a quelle salvate.');
  order.pallets=pallets;detail=`Ordine ${order.customer}: pedane scelte a mano: ${orderPalletsText(state,pallets,true)}.`;break;
 }
 case 'order.prepare':{
  const order=orderById(action.orderId);
  if(order.status==='prepared')fail('È già pronto: usa «Annulla pronto» per cambiarlo.');
  if(order.status!=='reserved'&&order.status!=='partial')fail('Puoi segnare pronto soltanto un ordine prenotato o con un residuo da preparare.');
  const n=nextShipmentNumber(order);
  if(!openOrderLines(order).length)fail('Non c’è niente da preparare: la parte che resta è da produrre.');
  const name=(lotId:string)=>{const lot=lotById(lotId);return `${productOf(lot).code} lotto ${lot.code}`;};
  // Pedane contate al pronto (carichi, 11/12/2026): facoltative, da 0 a 99.
  const pallets=preparedPalletsInput(action.pallets);
  const input=prepareInput(action);const choiceBefore=orderChoicePending(order);
  // Collaudo dell'unione (difetto 3): «ha preso un altro lotto» (altLot, scheda TeamSystem) resta solo per le pagine e l'API
  // di prima, senza conferma del carico; con il foglio, le pedane o «Lotto diverso» il lotto preso si scrive con «Lotto diverso».
  if(Array.isArray(action.lines)&&action.lines.some(l=>l&&typeof l==='object'&&l.altLot===true)&&(input.sheet!==undefined||input.swaps.length>0||(action.load!==undefined&&action.load!==null)))fail(ALT_LOT_WITH_CONFIRM_TEXT);
  // Conferma del carico (F1): codice del foglio scritto; con un foglio superato da un rilascio non si salva (R6).
  // Correzione giro 1: dalle pagine e dall'API il codice serve sempre (niente conferma senza il foglio stampato).
  // Resta fuori solo «ha preso un altro lotto» (altLot) delle pagine di prima, che con il codice è rifiutato qui sopra: la
  // pagina di adesso non lo manda più e il numero del documento resta fermo finché il lotto preso non è registrato (S2).
  const legacyAltLot=Array.isArray(action.lines)&&action.lines.some(l=>l&&typeof l==='object'&&l.altLot===true);
  if(context.sheetRequired&&input.sheet===undefined&&!legacyAltLot)fail(SHEET_MISSING_TEXT,'sheet-missing');
  let confirm:PreparedConfirm={at:now};
  if(input.sheet!==undefined){
   const check=checkSheetCode(order,input.sheet);if(check.status==='reprint')fail(SHEET_REPRINT_TEXT,'reprint');
   confirm={at:now,sheet:input.sheet,...(check.status==='after'?{after:true as const}:{})};
  }
  const proposed=openOrderLines(order).map(l=>({lotId:l.lotId,quantity:l.quantity-l.shipped}));
  // Revisione 17/12 (difetto 2): righe e «da produrre» prima della conferma, per «Annulla pronto» (prepared.undo).
  const linesBefore=new Map<string,number>();for(const l of order.lines)linesBefore.set(l.lotId,(linesBefore.get(l.lotId)??0)+l.quantity);
  const toProduceBefore=new Map((order.toProduce??[]).map(x=>[x.productId,x.quantity]));
  const notes:string[]=[];const others:string[]=[];
  // 1. Lotto diverso (swaps), prima delle righe: stesse regole di swapLot; chi perde merce deve essere accettato (accept).
  if(input.swaps.length){
   const residual=(lotId:string)=>{const l=order.lines.find(x=>x.lotId===lotId);return l?l.quantity-l.shipped:0;};
   const delta=new Map<string,number>();const d=(lotId:string)=>delta.get(lotId)??0;
   const checked:{from:Lot;to:Lot;quantity:number;reason:string;note:string}[]=[];
   for(const sw of input.swaps){
    const from=lotById(sw.fromLotId);const unit=productOf(from).unit;
    const quantity=number(sw.quantity,'Quantità del lotto diverso',1);
    if(sw.fromLotId===sw.toLotId)fail('Scegli un lotto diverso da quello scritto.');
    const have=residual(from.id)+d(from.id);if(!have&&!order.lines.some(l=>l.lotId===from.id&&l.quantity>l.shipped))fail(`Il lotto ${from.code} non è nelle righe di questo ordine.`);
    if(quantity>have)fail(`Nell’ordine ci sono solo ${have} ${unit} del lotto ${from.code}.`);
    const to=notReturn(lotById(sw.toLotId));
    if(to.productId!==from.productId)fail(`Il lotto ${to.code} è di un altro articolo: il lotto preso deve essere dello stesso articolo.`);
    if(to.expiry&&to.expiry<today)fail(`Il lotto ${to.code} è scaduto: non può partire.`);
    if(to.quantity-to.blocked-heldOf(to)<residual(to.id)+d(to.id)+quantity){
     // Catena del freddo (fascicolo:207): si carica solo merce di lavorazioni chiuse, nessuna eccezione.
     if(state.sessions.some(x=>x.status==='active'&&x.productId===to.productId&&x.lotCode===to.code))fail(`Il lotto ${to.code} è ancora in produzione: si carica solo merce di lavorazioni chiuse. Chiudi la lavorazione, falli partire dopo oppure segna da chiarire.`,'lot-in-production');
     fail(`Nel gestionale il lotto ${to.code} ha solo ${to.quantity-to.blocked-heldOf(to)} ${unit} non bloccati: controlla il lotto preso.`);
    }
    delta.set(from.id,d(from.id)-quantity);delta.set(to.id,d(to.id)+quantity);
    checked.push({from,to,quantity,reason:optionalText(sw.reason,'Motivo del lotto diverso',300),note:optionalText(sw.note,'Nota del lotto diverso',300)});
   }
   const takes=swapTakes(state,order.id,checked.map(c=>({fromLotId:c.from.id,toLotId:c.to.id,quantity:c.quantity})));
   const losers=swapLosers(state,order.id,checked.map(c=>({fromLotId:c.from.id,toLotId:c.to.id,quantity:c.quantity})));
   if(losers.some(l=>!input.accept.includes(l.orderId))){
    const unitOfTake=(id:string)=>productOf(lotById(takes.find(t=>t.orderId===id)!.lotId)).unit;
    fail(`Questa conferma toglie merce ad altri ordini: ${losers.map(l=>`${l.customer} (${l.quantity} ${unitOfTake(l.orderId)}${l.ready?', già pronto: il pronto si annulla':''})`).join(', ')}. Per salvare conferma che quella merce passa a questo ordine.`,'losers');
   }
   // Un ordine pronto che perde merce torna prenotato, con il motivo (come «Annulla pronto»), ma non con un cartone rotto
   // da scartare: la voce del cartone sparirebbe con il pronto (collaudo F1, difetto 1).
   for(const l of losers.filter(x=>x.ready)){const open=preparedBrokenOpen(orderById(l.orderId));if(open.length)fail(`L’ordine ${l.customer} è pronto e ha un cartone rotto con lo scarto da registrare (${brokenList(open)}): registra prima lo scarto, poi conferma questo carico.`);}
   for(const l of losers.filter(x=>x.ready)){
    const o=orderById(l.orderId);const pn=o.prepared?.n??nextShipmentNumber(o);
    o.status=o.lines.some(x=>x.shipped>0)?'partial':'reserved';delete o.prepared;
    others.push(`Ordine ${o.customer}: pronto dell’uscita ${pn} annullato. Motivo: merce presa dall’ordine ${order.customer} al carico.${o.ts?.number?` ${docWords(o.ts.kind).Il} ${tsDocName(o.ts)} resta ${docWords(o.ts.kind).emesso} in TeamSystem: se la merce non parte, annull${docWords(o.ts.kind).lo} lì.`:''}`);
   }
   // La merce presa torna «da produrre» negli ordini che la perdono (D2b), nello stesso ordine dell'anteprima.
   for(const t of takes){
    const o=orderById(t.orderId);const lot=lotById(t.lotId);const line=o.lines.find(x=>x.lotId===t.lotId)!;
    line.quantity-=t.quantity;if(!line.quantity)o.lines=o.lines.filter(x=>x!==line);
    addToProduce(o,lot.productId,t.quantity);const pending=o.waitAll===undefined;const entry=logOrder(o,lot,-t.quantity,pending);
    if(pending)pendingNotes.push({order:o,entry,index:assigned.length});
    assigned.push(`tornati «da produrre» ${t.quantity} ${unitOf(lot.productId)} di ${lotName(lot)} nell’ordine ${o.customer}${pending?' (scelta del cliente da fare)':''}`);
   }
   for(const c of checked){
    const fromLine=order.lines.find(l=>l.lotId===c.from.id)!;fromLine.quantity-=c.quantity;if(!fromLine.quantity)order.lines=order.lines.filter(l=>l!==fromLine);
    const toLine=order.lines.find(l=>l.lotId===c.to.id);if(toLine)toLine.quantity+=c.quantity;else order.lines.push({lotId:c.to.id,quantity:c.quantity,shipped:0});
    logOrder(order,c.from,-c.quantity,false,true);logOrder(order,c.to,c.quantity,false,true);
    notes.push(`lotto diverso: ${productOf(c.to).code} lotto ${c.to.code} × ${c.quantity} al posto del lotto ${c.from.code}${c.reason?`, motivo: ${c.reason}`:''}${c.note?` (${c.note})`:''}`);
   }
   // La merce lasciata libera nel lotto proposto va subito agli ordini in attesa.
   assignAfterTransfer=true;
  }
  // 2. Righe del pronto (sulle righe dopo il lotto diverso).
  const openLines=openOrderLines(order);
  let lines:PreparedLine[];
  if(action.lines===undefined)lines=openLines.map(l=>({lotId:l.lotId,quantity:l.quantity-l.shipped,open:l.quantity-l.shipped}));
  else{
   if(!Array.isArray(action.lines)||action.lines.some(l=>!l||typeof l!=='object'||typeof l.lotId!=='string'||(l.altLot!==undefined&&typeof l.altLot!=='boolean')))fail('Righe del pronto non valide.');
   if(new Set(action.lines.map(l=>l.lotId)).size!==action.lines.length)fail('Il pronto contiene lotti duplicati.');
   const openIds=new Set(openLines.map(l=>l.lotId));
   for(const l of action.lines)if(!order.lines.some(row=>row.lotId===l.lotId))fail('Il lotto non appartiene all’ordine.');
   if(action.lines.length!==openLines.length||action.lines.some(l=>!openIds.has(l.lotId)))fail('L’ordine è cambiato: ricarica e rifai il pronto.');
   lines=openLines.map(row=>{
    const input=action.lines!.find(l=>l.lotId===row.lotId)!;const residual=row.quantity-row.shipped;
    const quantity=number(input.quantity,'Quantità pronta');if(quantity>residual)fail(`${name(row.lotId)}: la quantità pronta supera il residuo dell’ordine (${residual}).`);
    const line:PreparedLine={lotId:row.lotId,quantity,open:residual};
    if(quantity<residual){
     if(!PREPARED_REASONS.includes(input.reason as PreparedReason))fail(`${name(row.lotId)}: scegli il motivo.`);
     line.reason=input.reason as PreparedReason;
     const note=optionalText(input.note,'Motivo',300);
     if(line.reason==='altro'&&!note)fail(`${name(row.lotId)}: con «Altro» scrivi il motivo.`);
     if(note)line.note=note;
    }
    // Riga spuntata «ha preso un altro lotto»: resta da cambiare finché order.swapLot non la registra (collaudo 14/12).
    if(input.altLot===true&&quantity>0)line.altLot=true;
    return line;
   });
   if(!lines.some(l=>l.quantity>0))fail('Nel pronto serve almeno una riga con quantità.');
  }
  // 3. Cartoni in più (fascicolo:174): solo con «cliente d'accordo» e da merce libera; la riga dell'ordine cresce.
  for(const ex of input.extra){
   const lot=notReturn(lotById(ex.lotId));const quantity=number(ex.quantity,'Cartoni in più',1);const label=name(lot.id);
   if(ex.agreed!==true)fail(`${label}: i cartoni in più si salvano solo con «cliente d’accordo».`);
   const inOrder=order.lines.some(l=>lotById(l.lotId).productId===lot.productId)||(order.toProduce??[]).some(x=>x.productId===lot.productId);
   if(!inOrder)fail(`${label}: l’articolo non è in questo ordine.`);
   if(lot.expiry&&lot.expiry<today)fail(`Il lotto ${lot.code} è scaduto: non può partire.`);
   const row=lines.find(l=>l.lotId===lot.id);
   if(row&&row.quantity<row.open)fail(`${label}: cartoni in più e riga ridotta sullo stesso lotto: correggi le quantità.`);
   if(free(lot)<quantity)fail('Sono cartoni di altri ordini: toglili dal camion oppure segna da chiarire.','extra-not-free');
   const note=optionalText(ex.note,'Nota dei cartoni in più',300);
   const line=order.lines.find(l=>l.lotId===lot.id);if(line)line.quantity+=quantity;else order.lines.push({lotId:lot.id,quantity,shipped:0});
   if(row){row.quantity+=quantity;row.open+=quantity;}else lines.push({lotId:lot.id,quantity,open:quantity});
   logOrder(order,lot,quantity,false,true);
   // Con una parte da produrre dello stesso articolo, i cartoni in più la riducono: il cliente non li riceve due volte.
   const want=order.toProduce?.find(x=>x.productId===lot.productId);
   if(want){want.quantity-=Math.min(want.quantity,quantity);order.toProduce=order.toProduce!.filter(x=>x.quantity>0);if(!order.toProduce.length)delete order.toProduce;}
   notes.push(`cartoni in più con il cliente d’accordo: ${label} × ${quantity}${note?` (${note})`:''}`);
  }
  // 4. Cartone rotto (R7 v4, correzioni v4.1 punto 4): solo sulle righe ridotte con «Altro».
  const broken:PreparedBroken[]=[];
  if(input.closeRest&&input.broken.some(b=>b.later===true))fail('«Il cliente non vuole il resto» e «lo vuole dopo» insieme: scegli una sola strada.');
  // Revisione 17/12 (difetto 1): con il residuo chiuso il cartone «da decidere» uscirebbe dalla riga e il suo scarto non si
  // potrebbe più registrare (ordine bloccato). Prima la risposta Sì/No, poi il residuo chiuso.
  if(input.closeRest&&input.broken.some(b=>b.decide===true))fail(CLOSE_REST_DECIDE_TEXT);
  for(const b of input.broken){
   const row=lines.find(l=>l.lotId===b.lotId);const label=name(b.lotId);
   if(!row||row.quantity>=row.open||row.reason!=='altro')fail(`${label}: il cartone rotto si segna sulla riga ridotta con «Altro».`);
   const quantity=number(b.quantity,'Cartoni rotti',1);const missing=row!.open-row!.quantity;
   if(quantity>missing)fail(`${label}: i cartoni rotti superano quelli che mancano (${missing}).`);
   const decide=b.decide===true&&b.later===undefined;const decided=b.decide===undefined&&typeof b.later==='boolean';
   if(!decide&&!decided)fail(`${label}: cartone rotto, scegli se il cliente lo vuole dopo.`);
   const lot=lotById(b.lotId);
   if(decided){
    // La quantità rotta si chiude sulla riga e resta tenuta fuori dalla merce libera (reservationIndex) fino allo scarto
    // con brokenOf: nessun altro ordine la prende, né in questo evento né dopo (collaudo F1, difetto 1).
    const line=order.lines.find(l=>l.lotId===lot.id)!;line.quantity-=quantity;if(!line.quantity)order.lines=order.lines.filter(l=>l!==line);
    row!.open-=quantity;if(row!.quantity===row!.open){delete row!.reason;delete row!.note;}
    if(!row!.open)lines=lines.filter(l=>l!==row);
    logOrder(order,lot,-quantity,false,true);if(b.later)addToProduce(order,lot.productId,quantity);
    // «Lo vuole dopo» è già la scelta del cliente: parte subito quello che c'è (se la scelta non era in sospeso da prima).
    if(b.later&&order.waitAll===undefined&&!choiceBefore)order.waitAll=false;
    broken.push({lotId:lot.id,quantity,later:b.later,scrapped:false});
    notes.push(`cartone rotto: ${label} × ${quantity}, il cliente ${b.later?'lo vuole dopo':'non lo vuole'}. Scarto da registrare`);
   }else{
    broken.push({lotId:lot.id,quantity,decide:true,scrapped:false});
    notes.push(`cartone rotto: ${label} × ${quantity}, da decidere: scarto da registrare dall’amministrazione`);
   }
  }
  // 5. «Il cliente non vuole il resto»: le righe si riducono al pronto e la parte da produrre si chiude.
  if(input.closeRest){
   for(const line of [...order.lines]){
    const ready=lines.find(l=>l.lotId===line.lotId)?.quantity??0;const keep=line.shipped+ready;
    if(line.quantity>keep){const lot=lotById(line.lotId);logOrder(order,lot,keep-line.quantity,false,true);line.quantity=keep;}
   }
   order.lines=order.lines.filter(l=>l.quantity>0);delete order.toProduce;
   lines=lines.filter(l=>l.quantity>0);for(const l of lines){l.open=l.quantity;delete l.reason;delete l.note;}
   notes.push('residuo chiuso: il cliente non vuole il resto');
   // Revisione del reparto 17/12 (punto 3): i riporti entrati che non partono più con quest'ordine tornano in attesa.
   if(order.carried?.length){
    const keepOf=(productId:string)=>order.lines.filter(l=>state.lots.find(x=>x.id===l.lotId)?.productId===productId).reduce((t,l)=>t+l.quantity,0);
    const back=carriedBack(order,[...new Set(order.carried.map(c=>c.productId))].flatMap(p=>trimCarried(order,p,keepOf(p))),'il cliente non vuole il resto');
    if(back.length)notes.push(`i riporti tornano in attesa per il prossimo ordine: ${carryQtyText(back)}`);
   }
   assignAfterTransfer=true;
  }
  for(const l of lines){if(!l.quantity)continue;const lot=lotById(l.lotId);if(lot.expiry&&lot.expiry<today)fail(`Il lotto ${lot.code} è scaduto: non puoi prepararlo.`);if(lot.quantity-lot.blocked<l.quantity)fail(`${name(l.lotId)}: giacenza insufficiente per il pronto.`);}
  // E1: l'ordine «Aspetta tutto» che parte solo in parte chiede conferma; con il sì diventa «Parte subito».
  const partialReady=orderToProduceTotal(order)>0||lines.some(l=>l.quantity<l.open);let waitAllNote='';
  if(orderChoicePending(order)){
   // Scelta mai fatta (rilascio su un ordine senza E1): stessa conferma, poi «Parte subito».
   if(action.confirmPartial!==true)fail('Il cliente non ha ancora scelto se aspettare tutto: parte subito quello che c’è? Conferma nella finestra del pronto.');
   order.waitAll=false;waitAllNote=' Scelta del cliente fatta al pronto: parte subito quello che c’è.';
  }else if(order.waitAll===true&&partialReady){
   if(action.confirmPartial!==true)fail('Il cliente aveva chiesto tutto insieme: parte lo stesso? Conferma nella finestra del pronto.');
   order.waitAll=false;waitAllNote=' Il cliente aveva chiesto tutto insieme: confermato che parte lo stesso, ora «Parte subito quello che c’è».';
  }
  // 6. Pedane confermate (F4): versione 1, somme per lotto = righe pronte; il numero delle pedane viene da qui.
  let loads:LoadConfirm[]|undefined;let loadDetail='';
  if(action.load!==undefined&&action.load!==null){
   const want=new Map<string,number>();for(const l of lines)if(l.quantity>0)want.set(l.lotId,l.quantity);
   const res=confirmLoad(state,order,action.load,{want,departed:false,n,today});
   if(pallets!==undefined&&pallets!==res.load.pallets.length)fail(`Pedane: il numero scritto (${pallets}) non torna con le pedane confermate (${res.load.pallets.length}).`);
   const v1:LoadConfirm={v:1,at:now,...(context.actor?{by:context.actor}:{}),...(confirm.sheet?{sheet:confirm.sheet}:{}),...res.load};
   loads=[v1];loadDetail=` ${loadText(state,v1,res.proposed)}${res.warnings.length?` Attenzione: ${res.warnings.join(' ')}`:''}`;
  }
  const palletCount=loads?loads[0].pallets.length:pallets;
  const open=new Map(lines.map(l=>[l.lotId,l.open]));
  const changed=proposed.length!==open.size||proposed.some(p=>open.get(p.lotId)!==p.quantity);
  // Revisione 17/12 (difetto 2): differenza fra prima e dopo la conferma, senza i cartoni rotti decisi (il loro scarto non
  // si annulla). «Annulla pronto» la rimette con confirmUndoPlan.
  const linesAfter=new Map<string,number>();for(const l of order.lines)linesAfter.set(l.lotId,(linesAfter.get(l.lotId)??0)+l.quantity);
  const toProduceAfter=new Map((order.toProduce??[]).map(x=>[x.productId,x.quantity]));
  for(const b of broken)if(!b.decide){linesAfter.set(b.lotId,(linesAfter.get(b.lotId)??0)+b.quantity);if(b.later){const pid=lotById(b.lotId).productId;toProduceAfter.set(pid,(toProduceAfter.get(pid)??0)-b.quantity);}}
  const undoLines=[...new Set([...linesBefore.keys(),...linesAfter.keys()])].map(lotId=>({lotId,quantity:(linesBefore.get(lotId)??0)-(linesAfter.get(lotId)??0)})).filter(x=>x.quantity!==0);
  const undoToProduce=[...new Set([...toProduceBefore.keys(),...toProduceAfter.keys()])].map(productId=>({productId,quantity:(toProduceBefore.get(productId)??0)-(toProduceAfter.get(productId)??0)})).filter(x=>x.quantity!==0);
  const undo=undoLines.length||undoToProduce.length?{lines:undoLines,...(undoToProduce.length?{toProduce:undoToProduce}:{})}:undefined;
  order.prepared={n,at:now,lines,...(palletCount!==undefined?{pallets:palletCount}:{}),confirm,...(changed?{proposed}:{}),...(broken.length?{broken}:{}),...(loads?{loads}:{}),...(undo?{undo}:{})};order.status='prepared';
  delete order.unclear;
  const total=lines.reduce((t,l)=>t+l.quantity,0);const all=lines.reduce((t,l)=>t+l.open,0);
  const reduced=lines.filter(l=>l.quantity<l.open).map(l=>`${name(l.lotId)}: ${l.quantity} su ${l.open}, ${preparedReasonText(l)}.`);
  const still=orderToProduceTotal(order);
  const confirmText=notes.length||confirm.sheet?` Conferma del carico${confirm.sheet?` (foglio ${confirm.sheet}${confirm.after?', con righe arrivate dopo la stampa':''})`:''}${notes.length?`: ${notes.join('; ')}`:''}.${changed?` Proposto sul foglio: ${proposed.map(p=>`${name(p.lotId)} × ${p.quantity}`).join(', ')}.`:''}`:'';
  detail=`Ordine ${order.customer}: pronto per l’uscita ${n}, ${total} su ${all}${palletCount!==undefined?`, su ${palletCount} ${palletCount===1?'pedana':'pedane'}`:''}.${reduced.length?` ${reduced.join(' ')}`:''}${confirmText}${loadDetail}${still?` Restano da produrre ${toProduceText(order)}.`:''}${waitAllNote} Giacenza fisica invariata.${order.ts&&orderTsSig(order)!==order.ts.sig?' Il pronto è cambiato dopo il passaggio a TeamSystem: l’amministrazione deve rifare o confermare il documento.':''}${others.length?` ${others.join(' ')}`:''}`;break;
 }
 case 'order.unclear':{
  const order=orderById(action.orderId);
  if(order.status!=='reserved'&&order.status!=='partial')fail('Da chiarire si segna su un ordine non ancora pronto: annulla prima il pronto.');
  const note=text(action.note,'Nota',300);
  if(action.row!==undefined&&(typeof action.row!=='number'||!Number.isSafeInteger(action.row)||action.row<1||action.row>999))fail('Riga del foglio non valida.');
  order.unclear={at:now,note,...(action.row!==undefined?{row:action.row}:{})};
  detail=`Ordine ${order.customer}: da chiarire${action.row!==undefined?`, riga R${action.row}`:''}: ${note}. Il documento non si prepara finché non si conferma il carico. Giacenza fisica invariata.`;break;
 }
 case 'order.unprepare':{
  const order=orderById(action.orderId);if(order.status!=='prepared')fail('L’ordine non è pronto: non c’è un pronto da annullare.');
  const reason=text(action.reason,'Motivo dell’annullamento del pronto',300);const n=order.prepared?.n??nextShipmentNumber(order);
  detail=unprepareOrder(order,reason,n);break;
 }
 case 'order.palletsFix':{
  // Pedane confermate a versioni (F4): si aggiunge la versione v+1 con il motivo, mai si riscrive. Prima della partenza
  // le somme tornano con le righe pronte; dopo, con le quantità di tutti i documenti dell'uscita (correzioni comprese).
  const order=orderById(action.orderId);
  const live=action.n===undefined||action.n===null||(order.status==='prepared'&&order.prepared!==undefined&&action.n===order.prepared.n);
  let target:OrderPrepared|undefined;let first:OrderDocument|undefined;let n:number;const want=new Map<string,number>();
  if(live){
   const current=order.status==='prepared'?order.prepared:undefined;
   if(!current)fail('L’ordine non è pronto: scegli l’uscita partita da correggere.');
   target=current;n=current!.n;for(const l of current!.lines)if(l.quantity>0)want.set(l.lotId,l.quantity);
  }else{
   n=number(action.n,'Uscita',1);const docs=exitDocuments(order,n);if(!docs.length)fail(`Uscita ${n} non trovata in questo ordine.`);
   first=docs[0];target=first.prepared;
   for(const d of docs)for(const q of d.quantities)want.set(q.lotId,(want.get(q.lotId)??0)+q.quantity);
  }
  const loads=target?.loads;
  if(!target||!loads?.length)fail(`L’uscita ${n} non ha pedane confermate: annulla il pronto e conferma il carico con le pedane.`);
  const previous=loads!.at(-1)!;const v=previous.v+1;
  // F4b: le versioni nate dalle correzioni del lotto (una per correzione, exit[0].swaps) non contano per la v21.
  if(v-(live?0:first!.swaps?.length??0)>LOAD_VERSION_MAX)fail(LOADS_TOO_MANY_TEXT);
  const reason=text(action.reason,'Motivo della correzione delle pedane',300);
  const res=confirmLoad(state,order,action.load,{want,departed:!live,previous,n,today});
  const version:LoadConfirm={v,at:now,...(context.actor?{by:context.actor}:{}),reason,...res.load};
  // Nello stato la v1 e le ultime 4; le versioni di mezzo restano intere nello storico (il dettaglio di ogni evento).
  const all=[...loads!,version];const trimmed=all.length>LOADS_KEPT;
  target!.loads=trimmed?[all[0],...all.slice(-(LOADS_KEPT-1))]:all;
  const before=previous.pallets.length;const after=version.pallets.length;let tail='';
  if(live){
   const sig=order.ts?orderTsSig(order):undefined;target!.pallets=after;
   if(order.ts&&sig===order.ts.sig&&orderTsSig(order)!==order.ts.sig)tail=' Il numero delle pedane è cambiato dopo il passaggio a TeamSystem: l’amministrazione deve rifare o confermare il documento.';
  }else if(before!==after&&first?.doc?.number){
   const docName=tsDocName(first.doc);
   addFix('partito-diverso',`Pedane dell’uscita ${n} cambiate dopo la partenza (${docName}): ${before} → ${after}. Correggi il documento in TeamSystem.`,order);
   tail=` Pedane da ${before} a ${after}: correggi il documento ${docName} in TeamSystem.`;
  }
  // Correzione giro 1 (sim-breve 92): le EPAL della partenza non seguono le pedane; si ricorda la rettifica.
  if(!live&&before!==after)tail+=` EPAL registrate alla partenza: ${first?.load?.epalOut??0}. Non cambiano da sole: se sono cambiate anche loro, usa «Rettifica EPAL» (Ordini > Altro).`;
  detail=`Ordine ${order.customer}: pedane dell’uscita ${n} corrette${live?'':' dopo la partenza'}. Motivo: ${reason}. ${loadText(state,version)}${res.warnings.length?` Attenzione: ${res.warnings.join(' ')}`:''}${trimmed?' Versioni intermedie nello storico.':''}${v>=6?` ${LOADS_WARN_TEXT}`:''}${tail} Giacenza fisica invariata.`;break;
 }
 case 'order.dispatch':{detail=dispatchOrder(action);break;}
 case 'order.reschedule':{
  // Calendario (Teo, 11/12/2026): sposta la consegna. Cambia data consigliata e giorno di carico; nessun movimento, prenotazioni e foglio invariati.
  const order=orderById(action.orderId);
  if(order.status==='dispatched')fail(`L'ordine di ${order.customer} è già partito: non si sposta.`);
  if(order.status==='cancelled')fail(`L'ordine di ${order.customer} è annullato: non si sposta.`);
  const day=date(action.day,'Nuovo giorno di consegna');
  if(day<today)fail('Non puoi spostare una consegna nel passato.');
  if(day>addDays(today,180))fail('Nuovo giorno: al massimo fra 180 giorni.');
  const weekdays=['domenica','lunedì','martedì','mercoledì','giovedì','venerdì','sabato'];
  const dayText=(d:string)=>`${weekdays[new Date(d+'T12:00:00Z').getUTCDay()]} ${d.split('-').reverse().join('/')}`;
  const from=order.plan?.day??order.date;
  if(from===day)fail(`La consegna è già ${dayText(day)}: niente da spostare.`);
  const reason=optionalText(action.reason,'Motivo',300);
  order.date=day;let stopNote='';
  if(order.plan){
   order.plan.day=day;order.plan.at=now;
   if(order.plan.stop!==undefined){delete order.plan.stop;stopNote=' La fermata nel giro va rifatta in Carichi.';}
   if(order.plan.vehicleId&&!(state.vehicles??[]).some(v=>v.id===order.plan!.vehicleId&&v.active))delete order.plan.vehicleId;
  }
  // Un lotto già assegnato che scade prima del nuovo giorno: solo un avviso, il FEFO non cambia.
  const lots=openOrderLines(order).map(l=>lotById(l.lotId)).filter(l=>l.expiry&&l.expiry<day).map(l=>` Attenzione: il lotto ${l.code} di ${productOf(l).code} scade il ${l.expiry.split('-').reverse().join('/')}, prima della consegna.`).join('');
  // Documento già emesso in TeamSystem per l'uscita in corso: lo spostamento si fa, ma la data del trasporto la corregge l'amministrazione.
  const ts=order.ts;const issued=ts?.number&&ts.date&&ts.n===(order.prepared?.n??nextShipmentNumber(order))?` ${docWords(ts.kind).Il} ${tsDocName(ts)} è già ${docWords(ts.kind).emesso}: avvisa l'amministrazione per la data del trasporto.`:'';
  if(issued&&ts)addFix('spostato',`Consegna spostata a ${dayName(day)}: correggi la data del trasporto ${ts.kind==='DDT'?'nel':'nella'} ${tsDocName(ts)}.`,order);
  detail=`Ordine ${order.customer}: ${from?`consegna spostata da ${dayText(from)} a ${dayText(day)}`:`consegna fissata a ${dayText(day)} (prima senza data)`}.${reason?` Motivo: ${reason}.`:''}${lots}${stopNote}${issued}`;break;
 }
 case 'order.cancel':{
  const order=orderById(action.orderId);if(!activeOrder(order))fail('Questo ordine è già chiuso.');const reason=optionalText(action.reason,'Motivo dell’annullamento',300);
  const brokenLeft=openBroken(order);
  if(brokenLeft.length)fail(`Nell’ordine c’è un cartone rotto con lo scarto da registrare (${brokenList(brokenLeft)}): registra prima lo scarto, poi annulla l’ordine.`);
  const pallet=order.status==='prepared'?` Annullata anche la pedana pronta (uscita ${order.prepared?.n??nextShipmentNumber(order)}): va rimessa a posto in cella.`:'';
  // B6: l'annullamento toglie anche il «da produrre» (resta scritto nell'ordine annullato, i conti lo mostrano annullato).
  const produce=orderToProduceTotal(order)?` Annullato anche il da produrre: ${toProduceText(order)}.`:'';
  // Il «da produrre» resta scritto nell'ordine annullato con codice e unità di adesso: l'articolo può sbloccarsi e cambiare (A56-1).
  for(const x of order.toProduce??[]){const p=state.products.find(y=>y.id===x.productId);if(p){x.code=p.code;x.unit=p.unit;}}
  // Flusso TeamSystem (11/12/2026): il documento emesso va annullato anche lì; il passaggio dell'ordine si toglie.
  // Collaudo 8, giro 3: la voce e la frase dello storico le calcola annulledText (un documento unico ancora valido o già
  // partito con un altro ordine non si annulla: si toglie la merce di quest'ordine).
  const ts=order.ts;delete order.ts;
  const view=ts?noteAnnulled('tutto',order,[order],ts):undefined;
  const tsNote=!ts?.number?'':view&&view.case!=='annulla'?` Voce in «Da correggere in TeamSystem»: ${view.body}`:` Annulla ${docWords(ts.kind).il} ${tsDocName(ts)} anche in TeamSystem.`;
  // Giro 2 (punto 6): passato ma senza numero, l'amministrazione può aver già fatto il documento.
  if(ts&&!view)addFix('annullato',`Ordine annullato dopo il passaggio a TeamSystem (rif. ${ts.ref}), numero non registrato: controlla se il documento è già fatto in TeamSystem e, se c’è, annullalo.`,order);
  // Riporti (PR F, F15): quelli entrati in questo ordine e non partiti tornano in attesa, con la nota; times, prezzo e
  // giorni d'attesa (at della prima messa da parte, collaudo F16) restano.
  // La merce partita copre per prima i riporti (come in linePrices); torna al massimo quello che resta aperto.
  const back:Carryover[]=[];
  if(order.carried?.length&&order.customerId){
   const label=`${order.customerRef?.number?`n. ${order.customerRef.number} `:''}del ${carryDay(todayRome(order.createdAt??now))}`;
   const used=new Set((state.carryovers??[]).map(x=>x.id));
   for(const productId of new Set(order.carried.map(c=>c.productId))){
    const own=order.lines.filter(l=>state.lots.find(x=>x.id===l.lotId)?.productId===productId);
    let shipped=own.reduce((t,l)=>t+l.shipped,0);
    let open=own.reduce((t,l)=>t+l.quantity-l.shipped,0)+(order.toProduce??[]).filter(x=>x.productId===productId).reduce((t,x)=>t+x.quantity,0);
    for(const c of order.carried.filter(x=>x.productId===productId)){
     const gone=Math.min(c.quantity,shipped);shipped-=gone;const quantity=Math.min(c.quantity-gone,open);open-=quantity;
     if(quantity<=0)continue;
     back.push({id:used.has(c.carryId)?id():c.carryId,customerId:order.customerId,productId,quantity,fromOrderId:c.fromOrderId,...(c.fromCustomerOrderNo?{fromCustomerOrderNo:c.fromCustomerOrderNo}:{}),fromDate:c.fromDate,times:c.times,...(c.price?{price:c.price}:{}),at:c.at??now,...(context.actor?{by:context.actor}:{}),note:`tornato dall’ordine ${label} annullato`});
    }
   }
   if(back.length)(state.carryovers??=[]).push(...back);
  }
  order.status='cancelled';order.closedAt=now;delete order.prepared;if(reason)order.cancelNote=reason;
  detail=`Ordine ${order.customer}: ${order.lines.some(l=>l.shipped>0)?'residuo annullato':'ordine annullato'}, prenotazioni liberate.${produce}${reason?` Motivo: ${reason}.`:''}${pallet} Le uscite già registrate rimangono nello storico.${tsNote}${back.length?` I riporti tornano in attesa per il prossimo ordine: ${carryQtyText(back)}.`:''}`;break;
 }
 case 'order.waitAll':{
  // E1 (Teo, 03/12/2026): la scelta si cambia dalla scheda, solo amministrazione (lib/permissions.ts), nello storico.
  const order=orderById(action.orderId);if(!activeOrder(order))fail('Questo ordine è già chiuso.');
  if(typeof action.waitAll!=='boolean')fail('Scelta non valida.');
  if(!orderToProduceTotal(order))fail('Non c’è una parte da produrre: la scelta non serve.');
  if(order.waitAll===action.waitAll)fail(action.waitAll?'Il cliente aspetta già tutto.':'È già «Parte subito quello che c’è».');
  order.waitAll=action.waitAll;
  detail=`Ordine ${order.customer}: ${action.waitAll?'il cliente aspetta tutto (in attesa di produzione)':'parte subito quello che c’è'}. Da produrre: ${toProduceText(order)}.`;break;
 }
 case 'order.document':{const order=orderById(action.orderId);const documentRef=text(action.documentRef,'Riferimento documento',120);if(!order.lines.some(line=>line.shipped>0))fail('Registra prima l’uscita della merce.');order.documentRef=documentRef;order.documents.push({reference:documentRef,at:now,quantities:[]});detail=`Ordine ${order.customer}: collegato documento ${documentRef}. Nessun nuovo scarico di magazzino.`;break;}
 case 'vehicle.add':{
  const vehicles=state.vehicles??[];
  if(vehicles.length>=VEHICLES_MAX)fail(`Al massimo ${VEHICLES_MAX} mezzi: disattiva quelli che non usi più.`);
  const vehicle:Vehicle={id:id(),...normalizeVehicle(action.vehicle,vehicles),active:true};state.vehicles=[...vehicles,vehicle];
  // Giro 2 (punto 5): un mezzo senza ATP si salva (per scriverlo dopo), ma l'avviso lo dice subito.
  const atpNow=atpStatus(vehicle,today);const atpWarn=atpNow==='missing'?' Prima di usarlo serve l’ATP: scrivi classe e scadenza, senza non parte.':atpNow==='expired'?' ATP scaduto: così non parte.':'';
  detail=`Mezzo ${vehicleSummary(vehicle)} aggiunto: ${vehicle.slots} posti pedana${vehicle.across===3?', 3 pedane affiancate':''}${vehicle.lift?', sponda idraulica':''}, ${vehicleAtpText(vehicle)}.${atpWarn}`;break;
 }
 case 'vehicle.update':{
  const vehicle=(state.vehicles??[]).find(v=>v.id===action.vehicleId)??fail('Mezzo non trovato.');
  const input=normalizeVehicle(action.vehicle,state.vehicles!,vehicle.id);
  const changes=vehicleChanges(vehicle,input);
  if(!changes.length)fail('Nessuna modifica da salvare: il mezzo è uguale a quello salvato.');
  const before=vehicleSummary(vehicle);
  for(const key of Object.keys(vehicle) as (keyof Vehicle)[])if(key!=='id'&&key!=='active')delete vehicle[key];
  Object.assign(vehicle,input);detail=`Mezzo ${before} aggiornato: ${changes.join('; ')}.`;break;
 }
 case 'vehicle.active':{
  const vehicle=(state.vehicles??[]).find(v=>v.id===action.vehicleId)??fail('Mezzo non trovato.');
  if(typeof action.active!=='boolean')fail('Stato del mezzo non valido.');
  if(vehicle.active===action.active)fail(action.active?'Il mezzo è già attivo.':'Il mezzo è già disattivato.');
  vehicle.active=action.active;detail=`Mezzo ${vehicleSummary(vehicle)} ${action.active?'riattivato: torna nei carichi':'disattivato: non compare più nei carichi, i dati restano'}.`;break;
 }
 case 'carichi.update':{
  const {next,changes}=carichiSettingsUpdate(state.carichi,action.settings,today,now);
  if(Object.keys(next).length)state.carichi=next;else delete state.carichi;
  detail=`Impostazioni dei carichi aggiornate: ${changes.join('; ')}.`;break;
 }
 case 'order.customerRef':{
  const order=orderById(action.orderId);
  if(order.status==='cancelled')fail('L’ordine è annullato: il riferimento non serve.');
  const ref=customerRefInput({number:action.number,date:action.date},today);
  if(!ref){
   const old=customerRefText(order.customerRef??fail('L’ordine non ha un riferimento del cliente da togliere.'));delete order.customerRef;detail=`Ordine ${order.customer}: rif. ordine del cliente tolto (era ${old}).`;break;
  }
  if(order.customerRef&&customerRefText(order.customerRef)===customerRefText(ref))fail('Il riferimento è già questo: niente da cambiare.');
  order.customerRef=ref;detail=`Ordine ${order.customer}: rif. ordine del cliente ${customerRefText(ref)}.`;break;
 }
 /*
  * ===== Regole dei carichi (pezzo regole-carichi, decisioni di Teo dell'11/12/2026, docs/CARICHI.md) =====
  * Piano di carico, flusso TeamSystem (passa → emesso → partenza), correzioni, lotto preso diverso, EPAL. Solo stato caldo:
  * nessuna lettura dell'archivio, tranne archiveNeeds per id (order.docFix e order.fixShippedLot).
  */
 case 'load.plan':{
  // Piano di carico (giorno, mezzo, fermata): nessun movimento; righe, prenotazioni, FEFO e codice del foglio invariati.
  const dayText='Giorno di carico: scegli un giorno fra ieri e i prossimi 60 giorni.';
  const day=typeof action.day==='string'&&isoDay(action.day)?action.day:fail(dayText);
  if(day<addDays(today,-1)||day>addDays(today,60))fail(dayText);
  const entries=action.entries as unknown;const clear=(action.clear??[]) as unknown;
  if(!Array.isArray(entries)||!Array.isArray(clear)||entries.length+clear.length<1||entries.length+clear.length>350||entries.some(e=>!e||typeof e!=='object'||typeof (e as {orderId?:unknown}).orderId!=='string')||clear.some(x=>typeof x!=='string'))fail('Piano di carico non valido.');
  const list=entries as {orderId:string;vehicleId?:unknown;stop?:unknown;doc?:unknown}[];const cleared=clear as string[];
  const ids=[...list.map(e=>e.orderId),...cleared];if(new Set(ids).size!==ids.length)fail('Lo stesso ordine compare due volte nel piano.');
  if(list.some(e=>e.doc!==undefined&&e.doc!==null))fail('Il numero del documento si registra in «TeamSystem», non nel piano.');
  const placed:{order:Order;vehicle?:Vehicle;stop?:number}[]=[];
  for(const e of list){
   const order=orderById(e.orderId);
   if(!activeOrder(order))fail(`L’ordine di ${order.customer} è chiuso: non va in un carico.`);
   let vehicle:Vehicle|undefined;
   if(e.vehicleId!==undefined&&e.vehicleId!==null&&e.vehicleId!==''){
    if(order.delivery==='ritira')fail(`${order.customer} ritira la merce: non va su un nostro mezzo.`);
    vehicle=(state.vehicles??[]).find(v=>v.id===e.vehicleId&&v.active)??fail('Mezzo non trovato o disattivato: ricarica la pagina.');
   }
   let stop:number|undefined;
   if(e.stop!==undefined&&e.stop!==null){if(typeof e.stop!=='number'||!Number.isSafeInteger(e.stop)||e.stop<1||e.stop>99)fail('Fermata: un numero da 1 a 99.');stop=e.stop as number;}
   order.plan={day,...(vehicle?{vehicleId:vehicle.id}:{}),...(stop!==undefined?{stop}:{}),at:now};placed.push({order,vehicle,stop});
  }
  const removed=cleared.map(orderId=>{const order=orderById(orderId);delete order.plan;return order;});
  checkPlanStops(state,day);
  detail=loadPlanText(state,day,placed,removed);break;
 }
 case 'ts.send':{
  // «Passa a TeamSystem» (solo amministrazione): il documento è una bozza senza numero; il numero lo dà TeamSystem.
  const invalid='Passaggio a TeamSystem non valido.';const groups=action.groups as unknown;
  // Correzione giro 1 (simulazione lunga): oltre 50 documenti il rifiuto dice il limite.
  if(Array.isArray(groups)&&groups.length>TS_SEND_MAX)fail(TS_SEND_MAX_TEXT);
  if(!Array.isArray(groups)||!groups.length||groups.length>50||groups.some(g=>!g||typeof g!=='object'||!Array.isArray(g.orderIds)||!g.orderIds.length||g.orderIds.length>20||g.orderIds.some((x:unknown)=>typeof x!=='string')))fail(invalid);
  const all=(groups as {orderIds:string[]}[]).flatMap(g=>g.orderIds);if(new Set(all).size!==all.length)fail(invalid);
  // File ORDSEQ (pezzo F12): solo con l'interruttore acceso e solo con il carico confermato dal magazzino, senza «da chiarire».
  const via=action.via as unknown;if(via!==undefined&&(via!=='ordseq'||action.manual!==undefined))fail(invalid);
  if(via==='ordseq'&&state.carichi?.ordseqEnabled!==true)fail('Il file ORDSEQ per TeamSystem è spento: si accende in Configurazione solo dopo il Test in TeamSystem con Teo.');
  const lines:string[]=[];
  for(const g of groups as {orderIds:string[];kind:unknown}[]){
   const orders=g.orderIds.map(orderById);
   for(const o of orders)if(o.status!=='prepared')fail(tsNotReadyText(o));
   // Conferma e «da chiarire» nascono con F1 (ramo A): letti senza tipo, così la porta vale prima e dopo l'unione.
   if(via==='ordseq')for(const o of orders){
    if(!(o.prepared as {confirm?:unknown}|undefined)?.confirm)fail(`Per l’ordine di ${o.customer} manca la conferma del carico: nel file ORDSEQ vanno solo lotti e quantità confermati dal magazzino.`);
    const unclear=(o as {unclear?:{note?:string}}).unclear;
    if(unclear)fail(`L’ordine di ${o.customer} è da chiarire${unclear.note?` (${unclear.note})`:''}: prima si chiarisce, poi si passa a TeamSystem.`);
   }
   for(const o of orders)if(o.unclear)fail(tsUnclearText(o));
   for(const o of orders)altLotBlock(o);
   if(new Set(orders.map(o=>tsDocKey(o))).size>1)fail(TS_ONE_DOCUMENT);
   const kind=docKindInput(g.kind);
   for(const o of orders)if(o.ts?.number)fail(`Per l’ordine di ${o.customer} ${docWords(o.ts.kind).il} ${tsDocName(o.ts)} è già ${docWords(o.ts.kind).emesso}: per rifarlo usa prima «Annulla il passaggio».`);
   const {ref,ids,dropped}=tsAssign(state,orders,kind,now);
   if(via==='ordseq')for(const o of orders)o.ts!.via='ordseq';
   lines.push(`Passato a TeamSystem: ${DOC_KIND_NAMES[kind]} per ${orders[0].customer} (ordini ${ids.map(shortOrderId).join(', ')}), rif. ${ref} · ${action.manual===true?'copiato a mano':via==='ordseq'?'file ORDSEQ per TeamSystem':'file per TeamSystem'}.${dropped.length?` Passaggio di prima annullato per ${dropped.map(o=>o.customer).join(', ')}.`:''}`);
  }
  detail=lines.join(' ');break;
 }
 case 'ts.issue':{
  // Documento emesso in TeamSystem: numero e data scritti a mano (source 'xml': ritorno da file, non ancora costruito). Doppioni solo con
  // docIndex e con gli ordini caldi, mai con letture dell'archivio (piano gratuito).
  const invalid='Documenti emessi non validi.';const entries=action.entries as unknown;
  const yesNo=(v:unknown)=>v===undefined||typeof v==='boolean';
  if(!Array.isArray(entries)||!entries.length||entries.length>200||entries.some(e=>!e||typeof e!=='object'||!yesNo((e as {wrongPrevious?:unknown}).wrongPrevious)||!yesNo((e as {reuse?:unknown}).reuse)))fail(invalid);
  if(action.source!=='xml'&&action.source!=='mano')fail(invalid);
  const seen=new Set<string>();const lines:string[]=[];const issued:Order[]=[];
  // Difetto 6 della revisione #78: con lo scarico automatico spento ts.issue è quello di main 8e04a3f (niente «già
  // registrato», firma sempre nuova, nessuno scarico). Prova di confronto a seme fisso nella cartella della revisione.
  const auto=autoUnloadOn(state);
  // Revisore PR #69 (prova D): il file si registra tutto o niente, come per gli altri rifiuti per voce; il rifiuto lo dice.
  const fileNote=action.source==='xml'?' Nessun documento del file è stato registrato: ricarica il file dopo aver registrato il lotto preso.':'';
  for(const e of entries as {ref?:unknown;orderIds?:unknown;kind?:unknown;number?:unknown;date?:unknown;wrongPrevious?:boolean;reuse?:boolean}[]){
   let orders:Order[]=[];
   // F6: lo stesso numero e la stessa data di un documento già scaricato (ts.issue ripetuto): si salta, nessun secondo scarico.
   // Con un tipo diverso (DDT invece di fattura) non è lo stesso documento: rifiuto visibile che rimanda a «Correggi documento»
   // (revisione del reparto 17/12, gruppo 2: prima «Riferimento … non trovato» o «non è pronto»; prova tests/ts-tipo-diverso.test.ts).
   const again=(list:Order[],ref?:string):boolean=>{
    // Unione 17/12: con lo scarico automatico spento (difetto 6, #78) niente «già registrato» e niente rifiuto per tipo diverso.
    const number=normalizeDocNumber(e.number);if(!auto||!number||typeof e.date!=='string'||!list.length)return false;
    const docOf=(o:Order,anyKind=false)=>o.documents.find(d=>d.tsRef!==undefined&&(ref===undefined||d.tsRef===ref)&&d.doc?.number===number&&d.doc.date===e.date&&(anyKind||e.kind===undefined||d.doc.kind===e.kind))?.doc;
    if(!list.every(o=>docOf(o))){
     if((e.kind==='DDT'||e.kind==='FA')&&list.every(o=>docOf(o,true))){const doc=docOf(list[0],true)!;fail(`${docReference({kind:doc.kind,number,date:doc.date})} già ${docWords(doc.kind).registrato} per ${list[0].customer} e la merce è già scaricata: con il tipo «${DOC_KIND_NAMES[e.kind]}» non è lo stesso documento. Per cambiare il tipo usa «Correggi documento» (scheda dell’ordine › Altro).`);}
     return false;
    }
    const doc=docOf(list[0])!;
    lines.push(`${docReference({kind:doc.kind,number,date:doc.date})} già ${docWords(doc.kind).registrato} per ${list[0].customer}: la merce è già scaricata, niente di nuovo.`);return true;
   };
   if(typeof e.ref==='string'&&e.ref){
    const ref=e.ref;orders=state.orders.filter(o=>activeOrder(o)&&o.ts?.ref===ref);
    if(!orders.length&&again(state.orders.filter(o=>o.documents.some(d=>d.tsRef===ref)),ref))continue;
    if(!orders.length)fail(`Riferimento ${ref} non trovato: forse l’ordine è già partito o annullato.`);
    // Tutti gli ordini del documento devono essere ancora pronti (un «Annulla pronto» dopo il passaggio): come ts.send.
    for(const o of orders)if(o.status!=='prepared')fail(tsNotReadyText(o));
   }else if(Array.isArray(e.orderIds)&&e.orderIds.length&&e.orderIds.length<=20&&e.orderIds.every(x=>typeof x==='string')&&new Set(e.orderIds).size===e.orderIds.length){
    orders=(e.orderIds as string[]).map(orderById);
    if(orders.some(o=>o.status!=='prepared')&&again(orders))continue;
    for(const o of orders)if(o.status!=='prepared')fail(tsNotReadyText(o));
    for(const o of orders)altLotBlock(o,fileNote);
    if(new Set(orders.map(o=>tsDocKey(o))).size>1)fail(TS_ONE_DOCUMENT);
    const refs=new Set(orders.map(o=>o.ts?.ref));
    if(refs.size!==1||!orders[0].ts){
     // Ordini non ancora passati (o passati in gruppi diversi): si passano adesso, come ts.send ma senza sentAt.
     for(const o of orders)if(o.ts?.number)fail(`Per l’ordine di ${o.customer} ${docWords(o.ts.kind).il} ${tsDocName(o.ts)} è già ${docWords(o.ts.kind).emesso}: per rifarlo usa prima «Annulla il passaggio».`);
     tsAssign(state,orders,e.kind===undefined?defaultDocKind(state,orders[0]):docKindInput(e.kind));
    }
    const ref=orders[0].ts!.ref;orders=state.orders.filter(o=>activeOrder(o)&&o.ts?.ref===ref);
   }else fail(invalid);
   for(const o of orders)if(o.unclear)fail(tsUnclearText(o));
   for(const o of orders)altLotBlock(o,fileNote);
   const ts=orders[0].ts!;const kind=e.kind===undefined?ts.kind:docKindInput(e.kind);
   const number=normalizeDocNumber(e.number)??fail(DOC_NUMBER_TEXT);
   const day=date(e.date,'Data del documento');
   docYearCheck(e.number,day);
   if(day>today)fail('La data del documento non può essere dopo oggi.');
   if(day<addDays(today,-31))fail('La data del documento è di più di 31 giorni fa: controlla la data su TeamSystem.');
   const key=`${docSeriesKey(kind,day)}|${number}`;
   if(seen.has(key))fail(`Il file ha due documenti con ${docWords(kind).il} ${docWords(kind).name} ${number} del ${day.slice(0,4)}.`);seen.add(key);
   // Ordini dello stesso documento già partiti con questo riferimento: il loro documento è questo, non un doppione.
   const holders=new Set(orders.map(o=>o.id));const departed=new Set(orders.flatMap(o=>o.ts!.orders??[]).filter(id=>!holders.has(id)));
   const previous=ts.number&&ts.date?{kind:ts.kind,number:ts.number,date:ts.date}:undefined;
   // Collaudo 8: di un ordine già partito con questo documento conta solo l'uscita partita con questo passaggio; le sue altre
   // uscite sono documenti diversi (B parte col DDT 10 di A+B, poi col suo DDT 11: A non prende l'11, nemmeno dopo aver
   // cambiato numero: giro 2). L'uscita la dice ts.departed; per i passaggi salvati prima, quella con il numero che il
   // documento ha adesso. Mai tutte le uscite: un ordine dello stesso passaggio annullato o partito con altri documenti
   // non presta i suoi numeri (giro 2).
   const sameDoc=(d:OrderDocument)=>Boolean(previous&&d.doc?.number===previous.number&&docSeriesKey(d.doc.kind,d.doc.date)===docSeriesKey(previous.kind,previous.date));
   const linked=new Set(orders.flatMap(o=>o.ts!.departed??[]));
   const departedDocs=new Set(state.orders.filter(o=>departed.has(o.id)).flatMap(o=>{const mine=o.documents.filter(d=>linked.has(`${o.id}|${d.n}`));return mine.length?mine:o.documents.filter(sameDoc);}));
   const confirm=Boolean(previous&&previous.number===number&&docSeriesKey(previous.kind,previous.date)===docSeriesKey(kind,day));
   // S1 (revisione del reparto, 14/12): numero solo fra i numeri usati, preso con «Sì, … è di questo ordine: usalo qui».
   const reused=checkDocNumber(state,kind,day,number,{skipDocs:departedDocs,skipRef:ts.ref,skipIndex:confirm,reuse:e.reuse===true,offerReuse:true});
   // F6: la firma resta quella passata a TeamSystem se il pronto è cambiato dopo il passaggio (nessuno scarico, unloadBlock
   // lo dice); lo stesso numero registrato di nuovo è la conferma dell'amministrazione e prende la firma nuova.
   for(const o of orders){const sigOk=!auto||confirm||o.ts!.sig===undefined||orderTsSig(o)===o.ts!.sig;o.ts={...o.ts!,kind,number,date:day,issuedAt:now,source:action.source,sig:sigOk?orderTsSig(o):o.ts!.sig};}
   issued.push(...orders);
   addDocIndex(state,kind,day,number,today);
   if(reused)dropDocWhere(state,docSeriesKey(kind,day),number);
   // Il numero sostituito torna libero solo se chi scrive conferma «il numero di prima non è di questo ordine» (era sbagliato o è di un'altra uscita)
   // (1280 invece di 128; osservatore 14/12) e nessun altro documento lo usa. Altrimenti era un documento vero e resta fra
   // i numeri usati, così il doppione è rifiutato (collaudo finale 14/12).
   const wrong=Boolean(previous&&!confirm&&e.wrongPrevious===true);
   if(wrong){dropDocIndex(state,previous!.kind,previous!.date,previous!.number);markNotOurs(state,orders.map(o=>o.id),previous!);}
   else if(previous&&!confirm&&!docHeld(state,docSeriesKey(previous.kind,previous.date),previous.number))setDocWhere(state,previous.kind,previous.date,previous.number,`era di ${orders[0].customer} (ordine ${shortOrderId(orders[0].id)}), ${previous.kind==='DDT'?'sostituito':'sostituita'} ${onDay(today)} con «${docReference({kind,number,date:day})}»`);
   // Collaudo 8: con la casella, se il numero di prima è ancora su un'uscita già partita lo storico non dice «torna libero».
   const kept=wrong&&docHeld(state,docSeriesKey(previous!.kind,previous!.date),previous!.number);
   const replaced=previous&&!confirm?` · sostituisce ${docReference(previous)}, ${wrong?(kept?'ancora su un’altra uscita già partita: resta fra i numeri usati':'non è di questo ordine: torna libero'):'che resta fra i numeri usati'}`:'';
   const reuseText=reused?` · ${docReference({kind,number,date:day})} era fra i numeri già usati (${reused}): confermato che è di questo ordine`:'';
   lines.push(`Documento emesso in TeamSystem: ${docReference({kind,number,date:day})} per ${orders[0].customer} (ordini ${orders.map(o=>shortOrderId(o.id)).join(', ')}) · ${action.source==='xml'?'dal file di TeamSystem':'scritto a mano'}${confirm?' · confermato dopo la correzione':''}${replaced}${reuseText}.`);
  }
  // F6 (decisione di Teo, flusso a 8 passi): lo scarico parte da solo, nello stesso evento, dopo che tutti i numeri sono
  // scritti (la partenza li prende da order.ts). Controlli prima (unloadBlock); se la partenza rifiuta lo stesso, quell'ordine
  // torna com'era e resta il numero: ts.issue non fallisce mai per lo scarico.
  if(auto)for(const o of issued){
   const block=unloadBlock(state,o,today);
   if(block){lines.push(`Scarico non fatto per ${o.customer}: ${block}`);continue;}
   const at=state.orders.indexOf(o);const before=structuredClone(o);const quantities=state.lots.map(l=>l.quantity);
   const docIndex=structuredClone(state.docIndex);const epal=structuredClone(state.epal);const fixes=state.tsFixes;const movesBefore=moves.length;const droppedBefore=fixesDropped.length;
   try{
    const docDay=o.ts!.date!;const load=unloadLoad(o);
    lines.push(`Scarico automatico: ${dispatchOrder({type:'order.dispatch',orderId:o.id},{...(docDay!==today?{day:docDay}:{}),...(load?{load}:{})})}`);
   }catch(err){
    if(!(err instanceof DomainError))throw err;
    state.orders[at]=before;state.lots.forEach((l,i)=>{l.quantity=quantities[i];});
    if(docIndex===undefined)delete state.docIndex;else state.docIndex=docIndex;if(epal===undefined)delete state.epal;else state.epal=epal;
    if(fixes===undefined)delete state.tsFixes;else state.tsFixes=fixes;moves.length=movesBefore;fixesDropped.length=droppedBefore;
    lines.push(`Scarico non fatto per ${before.customer}: ${err.message}`);
   }
  }
  detail=lines.join(' ');break;
 }
 case 'ts.cancel':{
  const ids=action.orderIds as unknown;
  if(!Array.isArray(ids)||!ids.length||ids.length>50||ids.some(x=>typeof x!=='string'))fail('Annullamento del passaggio non valido.');
  const orders=(ids as string[]).map(orderById);
  // F7: già scaricato al numero del documento (passaggio consumato): se la merce non è partita c'è «Merce non partita».
  for(const o of orders)if(!o.ts){const sent=o.documents.findLast(d=>d.tsRef&&d.quantities.length);if(sent)fail(`L’ordine di ${o.customer} è già scaricato con ${sent.reference}: se la merce non è partita usa «Merce non partita» nella scheda dell’ordine.`);fail(`L’ordine di ${o.customer} non è passato a TeamSystem.`);}
  const issued=orders.some(o=>o.ts!.number);
  const reason=issued?text(action.reason,'Motivo',300):optionalText(action.reason,'Motivo',300);
  const lines:string[]=[];
  for(const ref of new Set(orders.map(o=>o.ts!.ref))){
   const group=state.orders.filter(o=>o.ts?.ref===ref);const ts=group[0].ts!;
   for(const o of group)delete o.ts;
   // Il numero annullato esce dall'indice (se nessun documento caldo lo usa): si può registrare di nuovo, anche sullo stesso ordine.
   if(ts.number&&ts.date)dropDocIndex(state,ts.kind,ts.date,ts.number);
   const w=docWords(ts.kind);
   // Giro 2 (punto 6): il documento emesso resta in TeamSystem: voce che resta finché l'amministrazione non la chiude.
   // Collaudo 8, giro 3: tutti gli ordini del passaggio perdono il documento; la voce va sull'ordine scelto e il testo (anche
   // per un documento unico già partito con un altro ordine) lo calcola annulledText.
   const view=noteAnnulled('passaggio',group.find(o=>(ids as string[]).includes(o.id))??group[0],group,ts);
   lines.push(`Passaggio a TeamSystem annullato per ${group[0].customer} (rif. ${ref}).${ts.number?(view&&view.case!=='annulla'?` Voce in «Da correggere in TeamSystem»: ${view.body}`:` ${w.Il} ${tsDocName(ts)} resta in TeamSystem: annull${w.lo} lì.`):''}`);
  }
  detail=`${lines.join(' ')}${reason?` Motivo: ${reason}.`:''}`;break;
 }
 case 'order.failedDelivery':{
  // Giro 1 (punto 17): la merce di un'uscita torna indietro. Reso in quarantena (bloccato, con il riferimento),
  // EPAL consegnate rientrate se dette, voce «Da correggere in TeamSystem» per nota di credito o annullamento. Una volta sola.
  const order=orderById(action.orderId);
  if(order.delivery==='ritira')fail('Il cliente ha ritirato: usa «Reso» se riporta la merce.');
  const reason=typeof action.reason==='string'&&action.reason.trim()?safeSlice(action.reason.trim(),300):fail('Motivo: scrivi perché la consegna non è riuscita.');
  const docs=exitDocuments(order,action.n);if(!docs.length)fail(`Uscita ${String(action.n)} non trovata in questo ordine.`);
  const first=docs[0];if(first.failed)fail(`La consegna non riuscita dell’uscita ${action.n} è già registrata.`);
  if(first.notLeft)fail(`La merce dell’uscita ${action.n} non è partita («Non parte più»): la consegna non riuscita non serve.`);
  // Giro 3 e 4: la consegna non riuscita riporta indietro l'uscita. I cartoni già rientrati con un reso (returned
  // sull'uscita) non tornano una seconda volta: in quarantena va solo il resto, per lotto. Uscita, EPAL e voce sempre.
  const want=first.doc?.number?{kind:first.doc.kind,number:normalizeDocNumber(first.doc.number)??first.doc.number,year:first.doc.date.slice(0,4)}:refDoc(first.reference);
  const key=want?`${want.kind}|${want.number}|${want.year??first.at.slice(0,4)}`:undefined;
  const sums=new Map<string,number>();for(const d of docs)for(const q of d.quantities)sums.set(q.lotId,(sums.get(q.lotId)??0)+q.quantity);
  const parts:string[]=[];const already:string[]=[];
  for(const [lotId,quantity] of sums){
   if(quantity<=0)continue;const from=lotById(lotId);const p=productOf(from);
   const back=Math.min(quantity,returnedOf(first,lotId));const left=quantity-back;
   if(back>0)already.push(`${p.code} lotto ${from.code} × ${back}`);
   setReturned(first,lotId,quantity);
   if(left<=0)continue;
   // Un record di reso nuovo per ogni lotto, nell'area del lotto partito, tutto bloccato: mai fuso con altri record.
   const target:Lot={id:id(),productId:from.productId,code:from.code,expiry:from.expiry,area:from.area,quantity:0,blocked:0,returnRef:first.reference,returnQty:left,...(key?{returnDoc:key}:{})};
   state.lots.push(target);number(left,'Giacenza');move(target,left,'return');target.blocked=left;
   parts.push(`${p.code} lotto ${from.code} × ${left} in ${from.area}`);
  }
  first.failed={at:now,reason};
  let epalText='';
  // Giro 2 (punto 7): il saldo torna a quello di prima della partenza (−consegnate +rese), non solo −consegnate.
  const out=first.load?.epalOut??0;const back=first.load?.epalIn??0;
  if(action.epalBack===true&&(out>0||back>0)){
   if(!order.customerId)epalText=' Cliente non in anagrafica: saldo EPAL non aggiornato.';
   else{const entry=epalEntry(state,order.customerId,today);const before=entry.balance;entry.balance+=back-out;entry.lastAt=today;epalText=` EPAL tornate come prima della partenza: consegnate ${out}, rese ${back} (saldo ${order.customer} ${signed(before)} → ${signed(entry.balance)}).`;}
  }
  if(key&&want)docFix(key,want);
  else addFix('non-riuscita',`Consegna non riuscita (${first.reference}): fai la nota di credito o annulla il documento in TeamSystem.`,order);
  detail=`Ordine ${order.customer}: consegna non riuscita dell’uscita ${action.n} (${first.reference}). Motivo: ${reason}. ${parts.length?`Merce tornata in quarantena, bloccata, nell’area del lotto: ${parts.join('; ')}.`:'Nessun cartone in più in quarantena.'}${already.length?` Merce già rientrata con i resi: ${already.join('; ')}.`:''}${epalText} Da fare in TeamSystem: nota di credito o annullamento del documento.`;break;
 }
 case 'order.notLeft':{
  // F7 (progetto v2/v3/v4): la merce di un'uscita già scaricata (di solito al numero del documento, F6) non è partita.
  // Solo amministrazione (lib/permissions.ts), anche per chi ritira. later: nessun movimento; never: storno nel lotto,
  // merce bloccata. Una volta per strada e per uscita; dopo «Parte più tardi» si può ancora «Non parte più», non il contrario.
  const order=orderById(action.orderId);const n=action.n;
  if(action.mode!=='later'&&action.mode!=='never')fail('Scegli «Parte più tardi» oppure «Non parte più».');
  const docs=exitDocuments(order,n);if(!docs.length)fail(`Uscita ${String(n)} non trovata in questo ordine.`);
  const first=docs[0];
  if(first.notLeft)fail(`«Non parte più» per l’uscita ${n} è già registrato.`);
  if(action.mode==='later'&&first.late)fail(`«Parte più tardi» per l’uscita ${n} è già registrato.`);
  if(first.failed)fail(`Per l’uscita ${n} è già registrata la consegna non riuscita: la merce è partita.`);
  if(first.returned?.some(r=>r.quantity>0))fail(`Per l’uscita ${n} ci sono già dei resi: la merce è partita. Usa «Reso».`);
  const reason=text(action.reason,'Motivo',300);
  const docLabel=first.doc?.number?tsDocName({kind:first.doc.kind,number:first.doc.number,date:first.doc.date}):first.reference;
  const docThe=first.doc?.number?`${docWords(first.doc.kind).il} ${docLabel}`:`il documento ${first.reference}`;
  const sums=new Map<string,number>();for(const d of docs)for(const q of d.quantities)sums.set(q.lotId,(sums.get(q.lotId)??0)+q.quantity);
  if(action.mode==='later'){
   const day=date(action.day,'Giorno della partenza');
   if(day<today)fail('Il giorno della partenza non può essere nel passato.');
   if(day>addDays(today,180))fail('Giorno della partenza: al massimo fra 180 giorni.');
   const where:NotLeftWhere=action.where==='cella'||action.where==='camion'?action.where:fail('Dove resta la merce: in cella oppure sul camion.');
   first.late={at:now,day,where,reason};
   // Come lo spostamento della consegna: un lotto dell'uscita che scade prima del giorno è solo un avviso.
   const expiring=[...sums.keys()].map(x=>state.lots.find(l=>l.id===x)).filter((l):l is Lot=>Boolean(l?.expiry&&l.expiry<day)).map(l=>` Attenzione: il lotto ${l.code} di ${productOf(l).code} scade il ${dmy(l.expiry)}, prima della consegna.`).join('');
   addFix('spostato',`Merce non partita con ${docThe}: parte ${dayName(day)}. Correggi la data del trasporto in TeamSystem.`,order);
   // Revisione PR #89 (righe 18-19 di A1): le pedane partite restano come sono, con l'avviso.
   const laterNotes=state.palletCfg?.on===true?palletsNotLeft(state,order.id,n,'later',today):[];
   detail=`Ordine ${order.customer}, uscita ${n} (${docLabel}): merce non partita, parte più tardi, ${dayName(day)}. Motivo: ${reason}. ${notLeftColdText(where)} Nessun movimento: la giacenza resta quella già scaricata.${expiring}${laterNotes.length?` ${laterNotes.join('. ')}.`:''}`;break;
  }
  // «Non parte più» chiude l'ordine: con un resto ancora da far partire prima si annulla l'ordine (order.cancel, che libera
  // prenotazioni, «da produrre» e pronto con le sue regole), poi lo storno.
  if(activeOrder(order))fail(`L’ordine di ${order.customer} ha ancora merce da far partire: prima annulla il resto dell’ordine (Annulla ordine), poi registra «Non parte più».`);
  const parts:string[]=[];
  const shippedOf=(productId:string)=>order.lines.filter(l=>state.lots.find(x=>x.id===l.lotId)?.productId===productId).reduce((t,l)=>t+l.shipped,0);
  const carriedProducts=[...new Set((order.carried??[]).map(c=>c.productId))];
  const shippedBefore=new Map(carriedProducts.map(p=>[p,shippedOf(p)]));
  for(const [lotId,quantity] of sums){
   if(quantity<=0)continue;
   const lot=lotById(lotId);let left=quantity;
   for(const line of order.lines.filter(l=>l.lotId===lotId)){const take=Math.min(left,line.shipped);line.shipped-=take;left-=take;}
   if(left>0)fail(`Il lotto ${lot.code} dell’uscita ${n} non torna con le righe dell’ordine: avvisa chi segue il gestionale.`);
   // Storno: movimento 'dispatch' positivo (come fixShippedLot), merce bloccata nel suo lotto fino al controllo del freddo.
   number(lot.quantity+quantity,'Giacenza');move(lot,quantity,'dispatch');lot.blocked+=quantity;
   parts.push(`${productOf(lot).code} lotto ${lot.code} × ${quantity}`);
  }
  first.notLeft={at:now,reason};
  // Revisione PR #89 (righe 17 e 19 di A1): le pedane partite con questa uscita tornano in cella; quelle di prima, avviso.
  const palletNotes=state.palletCfg?.on===true?palletsNotLeft(state,order.id,n,'never',today):[];
  // Revisione del reparto 17/12 (punto 3): la parte dei riporti coperta da questa merce, che ora non parte, torna in attesa.
  // Come in order.cancel la merce partita copre per prima i riporti: torna quello che era coperto prima e ora non più
  // (l'annullamento del resto ha già ridato la parte mai coperta, quindi niente torna due volte).
  const carriedHome:{c:OrderCarried;quantity:number}[]=[];
  for(const productId of carriedProducts){
   const list=order.carried!.filter(c=>c.productId===productId);const sum=list.reduce((t,c)=>t+c.quantity,0);
   const from=Math.min(sum,shippedOf(productId));const to=Math.min(sum,shippedBefore.get(productId)!);
   let start=0;for(const c of list){const end=start+c.quantity;const q=Math.max(0,Math.min(end,to)-Math.max(start,from));if(q>0)carriedHome.push({c,quantity:q});start=end;}
  }
  const carriedHomeBack=carriedBack(order,carriedHome,'non parte più');
  // Stesso documento con merce di altre uscite ancora partite: il documento si corregge, non si annulla; le EPAL tornano
  // quando non parte più niente del documento: tutte quelle registrate sulle sue uscite (a mano solo sulla prima; con lo
  // scarico al numero ogni ordine ha le sue, difetto 5 della revisione #78).
  const want=first.doc?.number?{kind:first.doc.kind,number:normalizeDocNumber(first.doc.number)??first.doc.number,year:first.doc.date.slice(0,4)}:refDoc(first.reference);
  const all=want?sentExits(state,{...want,year:want.year??first.at.slice(0,4)}):[];
  const others=all.filter(ex=>!(ex.order===order&&ex.n===n)&&!ex.first.notLeft);
  const loads=[...new Set([first,...all.map(ex=>ex.first)])].map(d=>d.load).filter((l):l is DispatchLoad=>Boolean(l));
  let epalText='';
  const out=loads.reduce((s,l)=>s+l.epalOut,0);const back=loads.reduce((s,l)=>s+l.epalIn,0);
  if(out||back){
   if(others.length)epalText=' Saldo EPAL non cambiato: nello stesso documento c’è merce di altri ordini.';
   else if(order.customerId&&state.epal?.[order.customerId]){const entry=state.epal[order.customerId];const before=entry.balance;entry.balance+=back-out;entry.lastAt=today;epalText=` EPAL tornate come prima della partenza: consegnate ${out}, rese ${back} (saldo ${order.customer} ${signed(before)} → ${signed(entry.balance)}).`;}
   else epalText=' Saldo EPAL non aggiornato: il cliente non ha un saldo EPAL nel gestionale.';
  }
  // L'ordine resta chiuso: annullato se non è partito niente, partito se restano altre uscite.
  let statusText=' L’ordine era già annullato.';
  if(order.status==='dispatched'&&!order.lines.some(l=>l.shipped>0)){order.status='cancelled';order.cancelNote=safeSlice(`Non parte più: ${reason}`,300);statusText=' Ordine chiuso: non è partito niente.';}
  else if(order.status==='dispatched')statusText=' Ordine chiuso: restano partite le altre uscite.';
  order.closedAt=now;
  // La voce «spostato» di questo documento non serve più: il documento si annulla o si corregge.
  const stale=`Merce non partita con ${docThe}:`;
  if(state.tsFixes?.some(f=>f.kind==='spostato'&&f.orderId===order.id&&f.text.startsWith(stale)))state.tsFixes=state.tsFixes.filter(f=>!(f.kind==='spostato'&&f.orderId===order.id&&f.text.startsWith(stale)));
  const todo=others.length?`correggi ${docThe} togliendo questa merce`:`annulla ${docThe}`;
  addFix('annullato',others.length?`Merce non partita, non parte più (${order.customer}): correggi ${docThe} in TeamSystem togliendo questa merce (nel documento c’è anche merce di altri ordini).`:`Merce non partita, non parte più (${order.customer}): annulla ${docThe} in TeamSystem.`,order);
  detail=`Ordine ${order.customer}, uscita ${n} (${docLabel}): la merce non parte più. Motivo: ${reason}. Merce tornata nel suo lotto e bloccata: ${parts.join('; ')}. Controllo della catena del freddo prima di sbloccarla.${statusText}${epalText} Da fare in TeamSystem: ${todo}.${carriedHomeBack.length?` I riporti tornano in attesa per il prossimo ordine: ${carryQtyText(carriedHomeBack)}.`:''}${palletNotes.length?` ${palletNotes.join('. ')}.`:''}`;break;
 }
 case 'load.printed':{
  const plans=action.plans as unknown;const sheets=action.sheets as unknown;const bad='Stampa dei carichi non valida.';
  if(!Array.isArray(plans)||!Array.isArray(sheets)||plans.length+sheets.length<1||plans.length>50||sheets.length>350)fail(bad);
  const s60=(v:unknown,max=160)=>typeof v==='string'&&v.length>0&&v.length<=max;
  for(const x of plans as {key?:unknown;code?:unknown}[])if(!x||!s60(x.key)||!s60(x.code,40))fail(bad);
  for(const x of sheets as Record<string,unknown>[])if(!x||!s60(x.orderId)||!s60(x.code,40)||!s60(x.plan)||!Number.isSafeInteger(x.n)||(x.n as number)<1||!Number.isSafeInteger(x.docs)||(x.docs as number)<0)fail(bad);
  const prev=state.loadPrints??{plans:{},sheets:{}};
  const keep=<T extends {at:string}>(m:Record<string,T>,max:number)=>Object.fromEntries(Object.entries(m).sort((a,b)=>b[1].at.localeCompare(a[1].at)).slice(0,max));
  const nextPlans={...prev.plans};for(const x of action.plans)nextPlans[x.key]={code:x.code,at:now};
  const nextSheets={...prev.sheets};for(const x of action.sheets){const known=state.orders.some(o=>o.id===x.orderId);if(known)nextSheets[x.orderId]={at:now,n:x.n,docs:x.docs,code:x.code,plan:x.plan};}
  state.loadPrints={plans:keep(nextPlans,LOAD_PRINTS_MAX.plans),sheets:keep(nextSheets,LOAD_PRINTS_MAX.sheets)};
  detail=`Stampa dei carichi: ${action.sheets.length} ${action.sheets.length===1?'scheda':'schede'}${action.plans.length?` e ${action.plans.length} ${(state.palletCfg?.on===true?(action.plans.length===1?'Foglio del camion':'Fogli del camion'):(action.plans.length===1?'foglio del mezzo':'fogli dei mezzi'))}`:''} mandati in stampa.`;break;
 }
 case 'ts.fixDone':{
  // Giro 1 (punto 3): solo l'amministrazione chiude una voce (lib/permissions.ts), sempre con il motivo.
  const reason=typeof action.reason==='string'&&action.reason.trim()?safeSlice(action.reason.trim(),300):fail('Motivo: scrivi cosa hai corretto in TeamSystem.');
  const fix=(state.tsFixes??[]).find(f=>f.id===action.fixId)??fail('Voce non trovata: forse è già stata chiusa. Ricarica la pagina.');
  state.tsFixes=state.tsFixes!.filter(f=>f!==fix);if(!state.tsFixes.length)delete state.tsFixes;
  detail=`Da correggere in TeamSystem: chiusa la voce «${fix.text}»${fix.customer?` (${fix.customer})`:''}. Motivo: ${reason}.`;break;
 }
 case 'order.docFix':{
  // Correzione del documento di un'uscita (solo amministrazione): riferimento e documento nuovi; carico invariato, nessun movimento.
  const order=orderById(action.orderId);const n=action.n;
  const exit=exitDocuments(order,n);if(!exit.length)fail(`Uscita ${String(n)} non trovata in questo ordine.`);
  const raw=(action.doc??{}) as {kind?:unknown;number?:unknown;date?:unknown};
  if((action.wrongPrevious!==undefined&&typeof action.wrongPrevious!=='boolean')||(action.reuse!==undefined&&typeof action.reuse!=='boolean'))fail('Correzione del documento non valida.');
  const kind=docKindInput(raw.kind);
  if(raw.number===undefined||raw.number===null||String(raw.number).trim()==='')fail('Scrivi il numero che ti ha dato TeamSystem.');
  const number=normalizeDocNumber(raw.number)??fail(DOC_NUMBER_TEXT);
  const day=date(raw.date,'Data del documento');if(day>today)fail('La data del documento non può essere dopo oggi.');
  docYearCheck(raw.number,day);
  const reason=text(action.reason,'Motivo della correzione',300);const responsible=text(action.responsible,'Responsabile',100);
  const doc={kind,number,date:day};const reference=docReference(doc);const old=exit[0].reference;
  if(old===reference)fail('Il documento è già questo: niente da correggere.');
  const oldDoc=exit.find(d=>d.doc)?.doc;
  // Collaudo 8, documento unico: le altre uscite e i passaggi dello stesso documento si correggono insieme, una volta sola.
  const {exits:otherExits,pending:otherTs}=sameDocumentExits(state,order,n);
  // Collaudo 7 (14/12): un numero tolto da un'altra uscita senza casella (numeri scambiati) si riprende con la stessa
  // conferma di ts.issue, «Sì, … è di questo ordine: usalo qui» (reuse), come promette l'aiuto della casella.
  // Collaudo 8: un numero ancora su un'altra uscita non si prende; il rifiuto dice la strada del numero di appoggio.
  const reused=checkDocNumber(state,kind,day,number,{skipDocs:new Set([...exit,...otherExits.map(x=>x.d)]),...(otherTs.length?{skipRef:otherTs[0].ts!.ref}:{}),reuse:action.reuse===true,offerReuse:true,exitHint:'Controlla il numero su TeamSystem. Se i numeri di due uscite sono scambiati, metti prima qui un numero di appoggio che in TeamSystem non c’è, spuntando «Il numero di prima non è di questa uscita»; poi correggi l’altra uscita e infine torna qui con il numero giusto, spuntando di nuovo la casella: così il numero di appoggio torna libero.'});
  if(reused)dropDocWhere(state,docSeriesKey(kind,day),number);
  for(const d of exit){d.reference=reference;d.doc={...doc,...(d.doc?.shared?{shared:true as const}:{})};}
  if(order.documentRef===old)order.documentRef=reference;
  for(const {o,d} of otherExits){const was=d.reference;d.reference=reference;d.doc={...doc,...(d.doc?.shared?{shared:true as const}:{})};if(o.documentRef===was)o.documentRef=reference;}
  for(const o of otherTs)o.ts={...o.ts!,kind,number,date:day};
  const alsoFor=[...new Set([...otherExits.map(({o,d})=>`${o.customer} (ordine ${shortOrderId(o.id)}, uscita ${d.n})`),...otherTs.map(o=>`${o.customer} (ordine ${shortOrderId(o.id)}, non ancora partito)`)])];
  // Come ts.issue (collaudo 3, 14/12): il numero di prima torna libero solo con «Il numero di prima non è di questo ordine»;
  // senza, resta fra i numeri usati e docWhere dice dov'era (revisione del reparto, S1).
  const before=oldDoc?.number?{kind:oldDoc.kind,number:oldDoc.number,date:oldDoc.date}:undefined;
  const replaced=docReplaces(before,kind,number,day);const wrong=replaced&&action.wrongPrevious===true;
  if(wrong){dropDocIndex(state,before!.kind,before!.date,before!.number);markNotOurs(state,[order.id,...otherExits.map(x=>x.o.id),...otherTs.map(o=>o.id)],before!);}
  // S1 (revisione del reparto, 14/12): il numero che resta fra i numeri usati sa dov'era, per il messaggio e la conferma.
  else if(replaced&&!docHeld(state,docSeriesKey(before!.kind,before!.date),before!.number))setDocWhere(state,before!.kind,before!.date,before!.number,`era sull’uscita ${n} di ${order.customer}, corretta ${onDay(today)} in «${reference}»`);
  const kept=wrong&&docHeld(state,docSeriesKey(before!.kind,before!.date),before!.number);
  addDocIndex(state,kind,day,number,today);
  const fixed=new Set([`${order.id}|${n}`,...otherExits.map(({o,d})=>`${o.id}|${d.n}`)]);
  if(state.docsPending){state.docsPending=state.docsPending.filter(p=>!fixed.has(`${p.orderId}|${p.n}`));if(!state.docsPending.length)delete state.docsPending;}
  detail=`Ordine ${order.customer}, uscita ${n}: documento corretto da «${old}» a «${reference}»${replaced?`; «${docReference(before!)}» ${wrong?(kept?'è ancora su un’altra uscita: resta fra i numeri usati':'non è di questa uscita: torna libero'):'resta fra i numeri usati'}`:''}${alsoFor.length?`; stesso documento corretto anche per ${alsoFor.join(', ')}`:''}${reused?`; «${reference}» era fra i numeri già usati (${reused}): confermato che è di questa uscita`:''}. Motivo: ${reason}. Responsabile: ${responsible}. Pedane, EPAL e mezzo invariati.`;break;
 }
 case 'order.swapLot':{
  // Lotto preso diverso prima della partenza (anche il laboratorio): cambia pronto e prenotazioni, non la giacenza.
  const order=orderById(action.orderId);
  const p=(order.status==='prepared'?order.prepared:undefined)??fail('Il lotto preso diverso si registra sull’ordine pronto, prima della partenza. Dopo la partenza lo corregge l’amministrazione.');
  if(action.fromLotId===action.toLotId)fail('Scegli un lotto diverso da quello scritto.');
  if(action.restSame!==undefined&&typeof action.restSame!=='boolean')fail('Lotto preso diverso non valido.');
  const from=lotById(action.fromLotId);const unit=productOf(from).unit;
  const ready=p.lines.find(l=>l.lotId===from.id&&l.quantity>0)??fail(`Il lotto ${from.code} non è nel pronto di questo ordine.`);
  const quantity=number(action.quantity,'Quantità',1);
  if(quantity>ready.quantity)fail(`Nel pronto ci sono solo ${ready.quantity} ${unit} del lotto ${from.code}.`);
  const to=notReturn(lotById(action.toLotId));
  if(to.productId!==from.productId)fail(`Il lotto ${to.code} è di un altro articolo: il lotto preso deve essere dello stesso articolo.`);
  if(to.expiry&&to.expiry<today)fail(`Il lotto ${to.code} è scaduto: non può partire.`);
  const mine=order.lines.find(l=>l.lotId===to.id);const already=mine?mine.quantity-mine.shipped:0;
  if(to.quantity-to.blocked<already+quantity)fail(`Nel gestionale il lotto ${to.code} ha solo ${to.quantity-to.blocked} ${unit} non bloccati: controlla il lotto preso.`);
  const reason=text(action.reason,'Motivo',300);
  // La merce del lotto preso diventa di quest'ordine: se la libera non basta, torna «da produrre» negli ordini non pronti (D2b).
  release(to,quantity-Math.max(0,free(to)));
  // F4b e revisione 17/12 (difetto 3): dopo la conferma del foglio il lotto si cambia rifacendo la conferma; prima (pronto
  // senza codice e uguale al foglio, o di prima) come su main. Dopo gli altri controlli, così i loro messaggi restano quelli
  // di prima; il rifiuto annulla anche il rilascio. Una riga «ha preso un altro lotto» (altLot) aspetta proprio questo cambio.
  if(sheetConfirmed(p)&&ready.altLot!==true)fail(SWAP_CONFIRMED_TEXT);
  const fromLine=order.lines.find(l=>l.lotId===from.id)!;fromLine.quantity-=quantity;if(!fromLine.quantity)order.lines=order.lines.filter(l=>l!==fromLine);
  if(mine)mine.quantity+=quantity;else order.lines.push({lotId:to.id,quantity,shipped:0});
  // Riga spuntata «ha preso un altro lotto» cambiata solo in parte: il segno resta finché non si dice che il resto è davvero
  // del lotto scritto (restSame) o non si cambia anche il resto (collaudo 3, 14/12).
  const wasMarked=ready.altLot===true;
  ready.quantity-=quantity;ready.open-=quantity;if(!ready.quantity||action.restSame===true)delete ready.altLot;if(!ready.open)p.lines=p.lines.filter(l=>l!==ready);
  const rest=wasMarked&&ready.quantity>0?(ready.altLot?` Il resto del lotto ${from.code} (${ready.quantity} ${unit}) resta da confermare: registra anche quello.`:` Il resto (${ready.quantity} ${unit}) è davvero del lotto ${from.code}.`):'';
  const toReady=p.lines.find(l=>l.lotId===to.id);if(toReady){toReady.quantity+=quantity;toReady.open+=quantity;}else p.lines.push({lotId:to.id,quantity,open:quantity});
  logOrder(order,from,-quantity);logOrder(order,to,quantity);
  // F4b: le pedane seguono il lotto (versione automatica); con il numero di TeamSystem la voce da correggere (caso 5c).
  const swapLoads=p.loads?.length?autoLoad(p,from.id,to.id,quantity,reason,new Map(p.lines.filter(l=>l.quantity>0).map(l=>[l.lotId,l.quantity]))):'';
  if(order.ts?.number)addFix('partito-diverso',lotFixText(p.n,order.ts.kind,order.ts.number,order.ts.date,from.code,to.code,quantity),order);
  detail=`Ordine ${order.customer}: lotto preso diverso nel pronto dell’uscita ${p.n}: ${productOf(to).code} lotto ${to.code} × ${quantity} al posto del lotto ${from.code}. Motivo: ${reason}. Giacenza fisica invariata.${swapLoads}${order.ts?.number?' Il documento in TeamSystem va corretto: avvisa l’amministrazione.':''}${rest}`;break;
 }
 case 'order.keepLot':{
  // Collaudo 4 (14/12): riga spuntata «ha preso un altro lotto» cambiata solo in parte, senza «gli altri N … sono davvero del
  // lotto»: «I rimanenti N … sono del lotto X: nessun cambio» toglie il segno senza registrare un lotto mai preso.
  // Pronto, prenotazioni e giacenza invariati; nello storico con autore e ora. Solo per righe segnate.
  const order=orderById(action.orderId);
  const p=(order.status==='prepared'?order.prepared:undefined)??fail('Il lotto rimasto si conferma sull’ordine pronto, prima della partenza.');
  if(typeof action.lotId!=='string')fail('Lotto rimasto non valido.');
  const lot=lotById(action.lotId);const unit=productOf(lot).unit;
  const ready=p.lines.find(l=>l.lotId===lot.id&&l.quantity>0)??fail(`Il lotto ${lot.code} non è nel pronto di questo ordine.`);
  if(ready.altLot!==true)fail(`La riga del lotto ${lot.code} non è segnata «ha preso un altro lotto»: niente da confermare.`);
  // Collaudo 5: una riga segnata mai cambiata in questo pronto si registra con «Lotto preso diverso».
  if(!swapReopened(order,lot.id))fail(`Il lotto ${lot.code} non è ancora cambiato in questo pronto: registra il lotto preso davvero con «Lotto preso diverso». «Nessun cambio» vale solo per i rimanenti di una riga già cambiata in parte.`);
  delete ready.altLot;
  detail=`Ordine ${order.customer}: nel pronto dell’uscita ${p.n} i rimanenti ${ready.quantity} ${unit} sono davvero del lotto ${lot.code} (${productOf(lot).code}): nessun cambio. Pronto, prenotazioni e giacenza invariati.`;break;
 }
 case 'order.fixShippedLot':{
  // Lotto partito diverso, dopo la partenza (solo amministrazione): due movimenti 'dispatch', così il richiamo dice il lotto vero.
  const order=orderById(action.orderId);const n=action.n;
  const exit=exitDocuments(order,n);if(!exit.length)fail(`Uscita ${String(n)} non trovata in questo ordine.`);
  if(exit[0].notLeft)fail(`La merce dell’uscita ${n} non è partita («Non parte più»): niente da correggere.`);
  if(action.fromLotId===action.toLotId)fail('Scegli un lotto diverso da quello scritto.');
  const from=lotById(action.fromLotId);const unit=productOf(from).unit;
  const quantity=number(action.quantity,'Quantità',1);
  const shipped=exit.reduce((t,d)=>t+d.quantities.filter(q=>q.lotId===from.id).reduce((s,q)=>s+q.quantity,0),0);
  if(quantity>shipped)fail(`All’uscita ${n} sono partiti solo ${shipped} ${unit} del lotto ${from.code}.`);
  const to=notReturn(lotById(action.toLotId));
  if(to.productId!==from.productId)fail(`Il lotto ${to.code} è di un altro articolo: il lotto preso deve essere dello stesso articolo.`);
  // Scaduto rispetto al giorno della partenza: un lotto scaduto dopo è partito quando era valido.
  if(to.expiry&&to.expiry<todayRome(exit[0].at))fail(`Il lotto ${to.code} è scaduto: non può partire.`);
  if(to.quantity-to.blocked<quantity)fail(`Nel gestionale il lotto ${to.code} ha solo ${to.quantity-to.blocked} ${unit} non bloccati: controlla il lotto preso.`);
  if((exit[0].swaps?.length??0)>=20)fail('Troppe correzioni su questo documento.');
  const reason=text(action.reason,'Motivo',300);const responsible=text(action.responsible,'Responsabile',100);
  release(to,quantity-Math.max(0,free(to)));
  const fromLine=order.lines.find(l=>l.lotId===from.id&&l.shipped>=quantity)??fail(`All’uscita ${n} sono partiti solo ${shipped} ${unit} del lotto ${from.code}.`);
  move(from,quantity,'dispatch');move(to,-quantity,'dispatch');
  fromLine.quantity-=quantity;fromLine.shipped-=quantity;if(!fromLine.quantity)order.lines=order.lines.filter(l=>l!==fromLine);
  const toLine=order.lines.find(l=>l.lotId===to.id);if(toLine){toLine.quantity+=quantity;toLine.shipped+=quantity;}else order.lines.push({lotId:to.id,quantity,shipped:quantity});
  let left=quantity;
  for(const d of exit){
   if(left<=0)break;const q=d.quantities.find(x=>x.lotId===from.id);if(!q)continue;const take=Math.min(left,q.quantity);
   q.quantity-=take;left-=take;d.quantities=d.quantities.filter(x=>x.quantity>0);
   const t=d.quantities.find(x=>x.lotId===to.id);if(t)t.quantity+=take;else d.quantities.push({lotId:to.id,quantity:take});
  }
  // F4b: le pedane seguono il lotto, nello stesso salvataggio. Somme = quantità di tutti i documenti dell'uscita, dopo la
  // correzione. Con load la versione scritta; senza, la proposta automatica. Queste versioni non contano per la v21.
  const target=exit[0].prepared;let shipLoads='';
  if(action.load!==undefined&&action.load!==null&&!target?.loads?.length)fail(`L’uscita ${n} non ha pedane confermate: correggi il lotto senza le pedane.`);
  if(target?.loads?.length){
   const want=new Map<string,number>();for(const d of exit)for(const q of d.quantities)want.set(q.lotId,(want.get(q.lotId)??0)+q.quantity);
   if(action.load!==undefined&&action.load!==null){
    const previous=target.loads.at(-1)!;
    const res=confirmLoad(state,order,action.load,{want,departed:true,previous,n,today});
    const version:LoadConfirm={v:previous.v+1,at:now,...(context.actor?{by:context.actor}:{}),reason,...res.load};
    const trimmed=pushLoad(target,version);
    shipLoads=` ${loadText(state,version)}${res.warnings.length?` Attenzione: ${res.warnings.join(' ')}`:''}${trimmed?' Versioni intermedie nello storico.':''}`;
   }else shipLoads=autoLoad(target,from.id,to.id,quantity,reason,want);
  }
  exit[0].swaps=[...(exit[0].swaps??[]),{at:now,fromLotId:from.id,toLotId:to.id,quantity,reason,responsible}];
  // A1 della v4 (caso 1b): con il documento di TeamSystem resta la voce da correggere; senza documento niente (caso 1c).
  const shipDoc=exit[0].doc;
  if(shipDoc?.number)addFix('partito-diverso',lotFixText(n,shipDoc.kind,shipDoc.number,shipDoc.date,from.code,to.code,quantity),order);
  detail=`Ordine ${order.customer}, uscita ${n} (${exit[0].reference}): partito il lotto ${to.code} al posto del lotto ${from.code} per ${quantity} ${unit}. Giacenze: ${from.code} +${quantity}, ${to.code} −${quantity}. Motivo: ${reason}. Responsabile: ${responsible}.${shipLoads}`;
  // Revisione PR #89 (riga 20 di A1): le pedane partite con l'uscita seguono il lotto vero.
  if(state.palletCfg?.on===true){const notes=palletsLotFixed(state,order.id,n,from.id,to.id,quantity);if(notes.length)detail+=` ${notes.join('. ')}.`;}
  break;
 }
 case 'epal.return':{
  const customer=(state.customers??[]).find(c=>c.id===action.customerId)??fail('Cliente non trovato.');
  const q=action.quantity;if(typeof q!=='number'||!Number.isSafeInteger(q)||q<1||q>999)fail('EPAL rese: un numero intero da 1 a 999.');
  const note=optionalText(action.note,'Nota',300);
  const entry=epalEntry(state,customer.id,today);const before=entry.balance;entry.balance-=q;entry.lastAt=today;
  detail=`EPAL rese da ${customer.code} · ${customer.name}: ${q}. Saldo ${signed(before)} → ${signed(entry.balance)}.${entry.started?'':' Saldo iniziale da registrare.'}${note?` Nota: ${note}.`:''}`;break;
 }
 case 'epal.adjust':{
  const customer=(state.customers??[]).find(c=>c.id===action.customerId)??fail('Cliente non trovato.');
  if(action.kind!=='iniziale'&&action.kind!=='rettifica')fail('Tipo: saldo iniziale oppure rettifica.');
  const delta=action.delta;const whole=typeof delta==='number'&&Number.isSafeInteger(delta);
  if(action.kind==='rettifica'&&(!whole||delta===0||Math.abs(delta)>999))fail('Rettifica: scrivi quante EPAL aggiungere o togliere (fino a 999).');
  if(action.kind==='iniziale'&&(!whole||delta<0||delta>999))fail('Saldo iniziale: un numero intero da 0 a 999.');
  if(action.kind==='iniziale'&&state.epal?.[customer.id]?.started)fail(`Il saldo iniziale di ${customer.name} è già registrato: per cambiarlo usa una rettifica.`);
  const reason=text(action.reason,'Motivo',300);const responsible=text(action.responsible,'Responsabile',100);
  const entry=epalEntry(state,customer.id,today);const before=entry.balance;entry.balance+=delta;entry.lastAt=today;if(action.kind==='iniziale')entry.started=true;
  detail=`EPAL di ${customer.code} · ${customer.name}: ${action.kind==='iniziale'?'saldo iniziale firmato':'rettifica'} ${delta<0?'−':'+'}${Math.abs(delta)}. Saldo ${signed(before)} → ${signed(entry.balance)}. Motivo: ${reason}. Responsabile: ${responsible}.`;break;
 }
 case 'production.start':{
  if(activeSession(state))fail('Chiudi e salva la lavorazione attiva prima di iniziarne un’altra.');const p=productByScan(state,text(action.code,'Codice articolo',80))??fail('Codice sconosciuto o articolo non finito: avvio non consentito.');
  const ident=identText(action.ident);
  const months=p.shelfLifeMonths??DEFAULT_SHELF_LIFE_MONTHS;
  // Un lotto scritto a mano deve essere una data di produzione vera AAMMGG; la conferma di una data diversa da oggi è nella finestra di avvio.
  const manualLot=action.lotCode===undefined||action.lotCode===''?undefined:text(action.lotCode,'Codice lotto',80);
  if(manualLot!==undefined&&!productionLotDay(manualLot))fail(`${PRODUCTION_LOT_FORMAT}.`);
  const manualExpiry=action.expiry===undefined||action.expiry===''?undefined:date(action.expiry,'Scadenza');
  // Nello stesso giorno, per lo stesso prodotto, un solo lotto proposto (Teo, 28/11/2026).
  const todays=todayLotFor(state,p.id,today);
  const previous=action.continueLot===true&&!todays?previousLotFor(state,p.id,today)??fail(`Nessuna produzione di ${p.code} negli ultimi ${LOT_CONTINUE_DAYS} giorni: non c’è un lotto da continuare.`):undefined;
  // Lotto scritto a mano diverso da quello proposto (Teo, 18/12/2026): controllato da manualLotCheck, vale anche se oggi
  // l'articolo ha già un lotto (MANUAL_LOT_OVER_TODAY) e resta segnato nella lavorazione e nel registro. Mai insieme a «Continua».
  const proposed=todays?.lotCode??productionLot(today);
  const typed=manualLot!==undefined&&manualLot!==proposed&&action.continueLot!==true&&(!todays||MANUAL_LOT_OVER_TODAY)?manualLot:undefined;
  // Scadenza scritta (revisione del reparto, 18/12/2026): dalla Linea (laboratorio) vale solo quella calcolata o quella
  // del lotto già esistente, anche senza lotto scritto (collaudo: la sola scadenza passava e il lotto di oggi nasceva con
  // quella data); dall'ufficio resta la «Scadenza diversa», ma non sopra il lotto di oggi.
  const lotForExpiry=manualLot??previous?.lotCode??proposed;
  if(manualExpiry!==undefined&&(context.role==='laboratorio'||(typed!==undefined&&todays))){
   const known=existingLotExpiry(state,p.id,lotForExpiry);const day=productionLotDay(lotForExpiry);
   const due=known??(day?productionExpiry(day,months):undefined);
   const why=known!==undefined?'quella del lotto già esistente':`data del lotto + ${months} mesi`;
   if(due!==undefined&&manualExpiry!==due)fail(context.role==='laboratorio'?`Dalla Linea la scadenza del lotto ${lotForExpiry} è il ${itDay(due)} (${why}): una scadenza diversa la scrive solo l’ufficio.`:`Oggi ${p.code} ha già il lotto ${todays!.lotCode}: con un lotto scritto sopra quello di oggi la scadenza è il ${itDay(due)} (${why}), una scadenza diversa non vale.`);
  }
  let lotCode:string,expiry:string,continuedFrom:Session['continuedFrom'],manualMark:Session['manualLot'];
  if(typed!==undefined){
   const check=manualLotCheck(state,p.id,typed,today,manualExpiry);
   if('error' in check)fail(check.error);
   ({lotCode,expiry}=check as ManualLot);manualMark={proposed};
  }else if(todays){
   if((manualLot!==undefined&&manualLot!==todays.lotCode)||(previous&&previous.lotCode!==todays.lotCode)||(manualExpiry!==undefined&&manualExpiry!==todays.expiry))fail(`Oggi ${p.code} ha già il lotto ${todays.lotCode} con scadenza ${todays.expiry}: senza scriverne un altro si usa questo, con la sua scadenza («Continua» e una scadenza diversa non valgono). Per un lotto diverso scrivilo come lotto a mano.`);
   lotCode=todays.lotCode;expiry=todays.expiry;
  }else if(previous){
   if(lotHeld(state,p.id,previous.lotCode))fail(lotHeldText(previous.lotCode));
   if((manualLot!==undefined&&manualLot!==previous.lotCode)||(manualExpiry!==undefined&&manualExpiry!==previous.expiry))fail('Continuando un lotto, lotto e scadenza sono quelli del lotto continuato.');
   lotCode=previous.lotCode;expiry=previous.expiry;continuedFrom={day:previous.day,sessionId:previous.sessionId};
  }else{
   // Lotto e scadenza dalla data di produzione (regola dell'etichetta); un lotto di un altro giorno ha la scadenza calcolata dalla sua data.
   lotCode=manualLot??productionLot(today);
   expiry=manualExpiry??productionExpiry(productionLotDay(lotCode)!,months);
  }
  if(expiry<today)fail('La scadenza della produzione non può essere passata.');
  const sameLot=state.lots.find(l=>l.productId===p.id&&l.code===lotCode&&l.expiry!==expiry)??state.sessions.find(s=>s.productId===p.id&&s.lotCode===lotCode&&s.expiry!==expiry);if(sameLot)fail(`Il lotto ${lotCode} esiste già con scadenza ${sameLot.expiry}: usa la stessa scadenza o un altro lotto.`);
  const counting=action.counting??'manual';if(counting!=='manual'&&counting!=='device')fail('Modalità di conteggio non valida.');
  if(counting==='device'&&!context.devicesEnabled)fail('Nessun ponte conta-cartoni attivo: avvia la lavorazione con conteggio manuale.');
  // Etichetta: quella scelta, oppure quella abbinata all'articolo nel catalogo; fissata nella lavorazione.
  const choices=labelsFor(state,p.code);
  // Con più modelli stampabili per lo stesso articolo il server non sceglie da solo: serve l'etichetta scelta.
  if((action.labelId===undefined||action.labelId==='')&&choices.filter(l=>LABEL_PRINTABLE.includes(l.status)).length>1)fail(`Più etichette nel catalogo per ${p.code}: scegli quella giusta.`);
  const template=action.labelId===undefined||action.labelId===''?choices[0]:choices.find(l=>l.id===action.labelId)??fail('Etichetta non abbinata a questo articolo nel catalogo.');
  const session:Session={id:id(),productId:p.id,productCode:p.code,productName:p.name,unitsPerBox:p.unitsPerBox,unit:p.unit,line:PRODUCTION_LINE,day:today,operator:text(action.operator,'Operatore',100),lotCode,expiry,ident,...(continuedFrom?{continuedFrom}:{}),...(manualMark?{manualLot:manualMark}:{}),status:'active',cartons:0,startedAt:now,source:counting,stockLoaded:false,...(p.piecesPerCarton?{piecesPerCarton:p.piecesPerCarton}:{}),...(p.pieceWeightG?{pieceWeightG:p.pieceWeightG}:{})};
  // File .nlbl caricato sulla Linea con un'impronta diversa da quella del catalogo (scelto a mano per nome): l'etichetta
  // vera può essere cambiata, quindi niente stampa automatica per questa lavorazione (revisione del PC reparto).
  const fileSha=action.labelFileSha256===undefined||action.labelFileSha256===''?undefined:typeof action.labelFileSha256==='string'&&/^[0-9a-f]{64}$/i.test(action.labelFileSha256)?action.labelFileSha256.toLowerCase():fail('Impronta del file dell’etichetta non valida.');
  const fileMismatch=Boolean(template&&fileSha&&template.nlblSha256!==fileSha);
  if(template){
   const auto=!fileMismatch&&labelAutoPrint(state,template.status,counting,template.zplFile,lotCode);
   session.label={templateId:template.id,folder:template.folder,name:template.name,status:template.status,...(template.zplFile?{zplFile:template.zplFile}:{}),...(template.zplSha256?{zplSha256:template.zplSha256}:{}),lotText:lotCode,expiryText:labelExpiryText(expiry),ident,auto,jobs:[],...(fileMismatch?{fileMismatch:true as const}:{})};
   if(auto)session.label.jobs.push(labelJob(session,'avvio',now,ident));
  }
  state.sessions.push(session);p.inUse=true;
  const lotNotPrintable=session.label&&!session.label.auto&&state.settings?.labelPrint==='automatica'&&counting==='device'&&LABEL_PRINTABLE.includes(session.label.status)&&!productionLotDay(lotCode);
  detail=`Lavorazione ${counting==='device'?'con conteggio fotocellule':'manuale'} avviata: ${p.code} · ${p.name} · lotto ${session.lotCode}${continuedFrom?` (continuato dal ${continuedFrom.day.split('-').reverse().join('/')})`:''}${manualMark?` scritto a mano (proposto ${manualMark.proposed})`:''}, scadenza ${session.expiry} · IDENT. ${ident} · ${session.operator}.${session.label?` Etichetta ${session.label.name} (${session.label.status})${session.label.fileMismatch?': file caricato diverso dal catalogo, stampa automatica non attiva: stampare da ZebraDesigner e rifare il catalogo':session.label.auto?': invio preparato per il ponte':lotNotPrintable?': lotto non nel formato AAMMGG, stampare da ZebraDesigner':''}.`:''}`;break;
 }
 case 'production.ident':{
  // L'IDENT. si cambia in qualsiasi momento della lavorazione, senza toccare il conteggio (Teo, 28/11/2026).
  const session=state.sessions.find(row=>row.id===action.sessionId)??fail('Lavorazione non trovata.');
  if(session.status!=='active')fail('La lavorazione è chiusa: l’IDENT. si cambia solo durante la lavorazione.');
  const ident=identText(action.ident);const from=session.ident??'';
  if(ident===from)fail(`L’IDENT. di questa lavorazione è già ${ident}.`);
  session.identChanges=[...(session.identChanges??[]),{at:now,from,to:ident}].slice(-IDENT_CHANGES_KEPT);session.ident=ident;
  // Con la stampa automatica fissata all'avvio, l'etichetta aggiornata parte subito.
  let queued=false;
  if(session.label){session.label.ident=ident;if(labelCanSend(state,session)){session.label.jobs=[...session.label.jobs,labelJob(session,'ident',now,ident)].slice(-LABEL_JOBS_KEPT);queued=true;}}
  detail=`IDENT. cambiato durante la lavorazione ${session.productCode} · lotto ${session.lotCode}: ${from||'—'} → ${ident}.${queued?' Etichetta aggiornata: invio preparato per il ponte.':session.label?.auto?' Etichetta aggiornata non inviata (stampa automatica spenta o modello non più stampabile nel catalogo): stamparla da ZebraDesigner.':''}`;break;
 }
 case 'labels.import':{
  // La durata vale quella della scheda del prodotto: una differenza con il modello diventa un avviso (Teo, 28/11/2026).
  // Durata del modello diversa dalla scheda: in automatico si stamperebbe la scheda, non quello che stampa oggi ZebraDesigner.
  // La voce diventa «bloccata» finché scheda e modello non coincidono (revisione del PC reparto, 29/11/2026). Dopo la decisione
  // di Teo si sblocca solo con un nuovo import: se cambia solo la scheda (Durata) si reimporta lo stesso catalogo-etichette.json,
  // se cambia il modello prima si rifà il catalogo sul PC (CATALOGO-ETICHETTE.cmd). Il controllo si fa solo qui, all'import.
  const labels=cleanLabels(action.labels).map(l=>{const diff=l.expiryMonths===undefined?[]:labelProducts(state,l).filter(x=>(x.shelfLifeMonths??DEFAULT_SHELF_LIFE_MONTHS)!==l.expiryMonths).map(x=>`Durata nel modello ${l.expiryMonths} mesi, nella scheda di ${x.code} ${x.shelfLifeMonths??DEFAULT_SHELF_LIFE_MONTHS}: in automatico si stamperebbe la scheda, quindi bloccata finché non coincidono.`);return diff.length?{...l,warnings:[...diff,...(l.warnings??[])].slice(0,10),status:LABEL_PRINTABLE.includes(l.status)?'bloccata' as const:l.status}:l;});state.labels=labels;
  const count=(s:LabelStatus)=>labels.filter(l=>l.status===s).length;
  // Una lavorazione in corso con la stampa automatica si ferma se il suo modello non è più stampabile nel catalogo nuovo.
  const stopped=state.sessions.filter(x=>x.status==='active'&&x.label?.auto&&!labelTemplateCurrent(state,x.label,x.productCode));
  detail=`Catalogo etichette importato: ${labels.length} modelli (${count('ok')} ok, ${count('avviso')} con avviso, ${count('bloccata')} bloccati, ${count('manca')} mancanti). Le lavorazioni già avviate tengono la loro etichetta${stopped.length?`; stampa automatica fermata per ${stopped.map(x=>`${x.productCode} · lotto ${x.lotCode}`).join(', ')} (modello non più stampabile nel catalogo): stampare da ZebraDesigner`:''}.`;break;
 }
 case 'production.count':{const session=state.sessions.find(row=>row.id===action.sessionId)??fail('Lavorazione non trovata.');if(session.status!=='active')fail('La lavorazione è chiusa.');if(session.source==='device')fail('Questa lavorazione è contata dalle fotocellule: non aggiungere cartoni a mano.');const cartons=number(action.cartons,'Cartoni da aggiungere',1);number(session.cartons+cartons,'Totale cartoni');session.cartons+=cartons;detail=`Conteggio manuale ${session.productCode}: +${cartons} cartoni, parziale ${session.cartons}.`;break;}
 case 'production.close':{
  const session=state.sessions.find(row=>row.id===action.sessionId)??fail('Lavorazione non trovata.');if(session.status!=='active')fail('La lavorazione è già stata salvata.');
  const override=optionalText(action.override,'Motivo della chiusura manuale');
  if(session.source==='device'&&!override)fail('Lavorazione contata dalle fotocellule: chiudila con il pulsante sulla linea oppure indica il motivo della chiusura manuale.');
  // A manual close of a photocell run (bridge down) records the cartons counted by hand: the server never received them.
  if(session.source==='device')session.cartons=number(action.cartons,'Cartoni contati a mano');
  const scrap=action.scrapCartons===undefined?0:number(action.scrapCartons,'Cartoni scartati');if(scrap>session.cartons)fail('Gli scarti non possono superare i cartoni letti.');
  const note=optionalText(action.note,'Nota di chiusura');if(scrap>0&&!note)fail('Indica il motivo degli scarti.');
  session.status='closed';session.closedAt=now;session.closedBy=session.source==='device'?'manual-override':'manual';if(scrap)session.scrapCartons=scrap;const closeNote=[override,note].filter(Boolean).join(' · ');if(closeNote)session.closeNote=closeNote;
  detail=`Lavorazione salvata: ${session.productCode} · ${session.cartons} cartoni letti${scrap?`, ${scrap} scartati`:''}.${override?` Chiusura manuale di una lavorazione da fotocellule: ${override}.`:''} ${loadProduction(session)} La prossima lavorazione parte da zero.`;break;
 }
 case 'production.deviceClose':{
  const session=state.sessions.find(row=>row.id===action.sessionId)??fail('Lavorazione non trovata.','session-unknown');
  if(session.status!=='active')fail('La lavorazione è già chiusa: verifica il conteggio del ponte.','session-closed');
  if(session.source!=='device')fail('La lavorazione attiva è manuale: il ponte non può chiuderla.','session-manual');
  if((session.line??PRODUCTION_LINE)!==(context.device!.line??PRODUCTION_LINE))fail('La lavorazione appartiene a un’altra linea.','session-other-line');
  const eventId=text(action.eventId,'Identificativo evento',128);
  const counter=(value:unknown,name:string)=>{if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)fail(`${name}: valore del contatore non valido.`);return value as number;};
  const start=counter(action.counterStart,'Contatore iniziale');const end=counter(action.counterEnd,'Contatore finale');const cartons=number(action.cartons,'Cartoni');
  let modulo:number|undefined;if(action.counterModulo!==undefined){modulo=counter(action.counterModulo,'Modulo contatore');if(modulo<2)fail('Modulo contatore non valido.');if(start>=modulo||end>=modulo)fail('Contatore fuori dal modulo dichiarato.');}
  const expected=modulo?(end-start+modulo)%modulo:end-start;if(expected!==cartons||cartons<0)fail('Cartoni non coerenti con i valori del contatore.','counter-mismatch');
  const closedAt=text(action.closedAt,'Ora di chiusura',40);if(!Number.isFinite(Date.parse(closedAt)))fail('Ora di chiusura non valida.');
  const anomalies=(action.anomalies??[]);if(!Array.isArray(anomalies)||anomalies.length>20||anomalies.some(a=>typeof a!=='string'||!a.trim()||a.length>60))fail('Anomalie non valide.');
  session.cartons=cartons;session.status='closed';session.closedAt=now;session.closedBy='device';
  session.device={eventId,deviceId:context.device!.id,counterStart:start,counterEnd:end,...(modulo?{counterModulo:modulo}:{}),deviceClosedAt:closedAt,anomalies:anomalies.map(a=>a.trim())};
  detail=`Lavorazione chiusa dal ponte: ${session.productCode} · ${cartons} cartoni letti (contatore ${start} → ${end}).${anomalies.length?` Anomalie da verificare: ${anomalies.join(', ')}.`:''} ${loadProduction(session)}`;break;
 }
 case 'production.adjust':{
  const session=state.sessions.find(row=>row.id===action.sessionId)??fail('Lavorazione non trovata.');
  if(typeof action.delta!=='number'||!Number.isSafeInteger(action.delta)||action.delta===0||Math.abs(action.delta)>1_000_000)fail('Cartoni da correggere: inserisci un numero intero diverso da zero (negativo per togliere).');
  if(session.source==='device'&&session.status==='active')fail('Lavorazione contata dalle fotocellule: correggila dopo la chiusura.');
  const reason=text(action.reason,'Causale della correzione',300);const responsible=text(action.responsible,'Responsabile',100);
  const before=session.cartons;const after=before+action.delta;
  if(after<0)fail('La correzione porterebbe i cartoni sotto zero.');if(after<(session.scrapCartons??0))fail('I cartoni non possono scendere sotto gli scarti registrati.');
  let stockDelta=0;const unit=session.unit??'';
  if(session.status==='closed'&&session.autoLoad&&!session.loadedLotId&&action.delta>0&&productionArea(state)){
   // Closed with auto-load but nothing loaded (e.g. 0 good cartons): the cartons added now enter stock.
   stockDelta=action.delta*session.unitsPerBox;loadInto(session,stockDelta,'production-adjust');
  }else if(session.status==='closed'&&session.stockLoaded&&session.loadedLotId){
   const lot=lotById(session.loadedLotId);stockDelta=action.delta*session.unitsPerBox;
   if(stockDelta<0&&-stockDelta>lot.quantity-lot.blocked)fail(`Del lotto ${lot.code} in ${lot.area} ci sono solo ${Math.max(0,lot.quantity-lot.blocked)} ${unit} non bloccati: la merce bloccata, partita o spostata in un’altra area non si può togliere con una correzione di produzione.`);
   // D2b: la merce prenotata tolta da una correzione torna «da produrre» negli ordini non pronti (B5).
   if(stockDelta<0)release(lot,-stockDelta-free(lot));
   move(lot,stockDelta,'production-adjust');session.loadedQuantity=(session.loadedQuantity??0)+stockDelta;
  }
  session.cartons=after;
  (session.corrections??=[]).push({id:id(),at:now,delta:action.delta,before,after,reason,responsible,...(context.actor?{actor:context.actor}:{}),stockDelta});
  detail=`Correzione produzione ${session.productCode} · lotto ${session.lotCode}: ${before} → ${after} cartoni (${action.delta>0?'+':''}${action.delta}). Causale: ${reason}. Responsabile: ${responsible}.${stockDelta?` Magazzino ${stockDelta>0?'+':''}${stockDelta} ${unit} sul lotto.`:session.status==='closed'&&!session.stockLoaded?' Lavorazione chiusa senza carico: magazzino invariato.':''}`;break;
 }
 case 'settings.update':{
  const input=action.settings??fail('Impostazioni mancanti.');const next:Settings={...(state.settings??{})};
  if(input.productionArea!==undefined){const area=text(input.productionArea,'Area di carico della produzione',60);next.productionArea=ensureArea(state,area);}
  if(input.autoLoad!==undefined){if(typeof input.autoLoad!=='boolean')fail('Carico automatico: valore non valido.');next.autoLoad=input.autoLoad;}
  if(input.labelProducer!==undefined)next.labelProducer=optionalText(input.labelProducer,'Produttore in etichetta',300);
  if(input.labelPrint!==undefined){if(input.labelPrint==='automatica')next.labelPrint='automatica';else if(input.labelPrint==='spenta')delete next.labelPrint;else fail('Stampa delle etichette: valore non valido.');}
  state.settings=next;
  detail=`Impostazioni di produzione aggiornate: carico automatico ${next.autoLoad===false?'disattivato':'attivo'}, area ${productionArea(state)}, stampa automatica delle etichette ${next.labelPrint==='automatica'?'accesa':'spenta'}.`;break;
 }
 // PEDANE (P1, 15/12/2026): interruttore e letture. Le altre azioni delle pedane le aggiungono P2-P7.
 case 'pallet.config':{
  if(typeof action.on!=='boolean')fail('Interruttore delle pedane: valore non valido.');
  const cfg=state.palletCfg??={on:false,seq:0,blank:0};cfg.on=action.on;state.pallets??=[];
  detail=`${PEDANE.switchLabel}: ${action.on?PEDANE.switchOn:PEDANE.switchOff}.${birthBlocked(state)?` ${birthBlocked(state)}`:''}`;break;
 }
 case 'pallet.read':{
  if(state.palletCfg?.on!==true)fail(PEDANE.errOff);
  // Una o più scansioni dello stesso salvataggio: ognuna una riga pallet.read, in ordine; lo stato cambia solo in u.
  const reads=normalizeReads(action.earlier===undefined?[action.read]:Array.isArray(action.earlier)?[...action.earlier,action.read]:[]);
  if(typeof reads==='string')fail(PEDANE.errRead);
  const list=reads as PalletRead[];
  for(const r of list)touchRead(state,r);
  for(const r of list.slice(0,-1))state.audit.push({id:id(),at:now,action:'pallet.read',detail:readDetail(r),...(context.actor?{actor:context.actor}:{})});
  detail=readDetail(list[list.length-1]);break;
 }
 // PEDANE (P4): Metti al posto; la scansione del posto è una riga pallet.read nello stesso salvataggio.
 case 'pallet.place':{
  if(state.palletCfg?.on!==true)fail(PEDANE.errOff);
  const snap=palletSnap(state);
  const placed=applyPlace(state,action as unknown as PlaceAction,now);const done='error' in placed?fail(placed.error):placed;
  if(done.read)state.audit.push({id:id(),at:now,action:'pallet.read',detail:readDetail(done.read),...(context.actor?{actor:context.actor}:{})});
  detail=done.detail;stampGesture(state,snap,now);break;
 }
 case 'pallet.printed':{
  if(state.palletCfg?.on!==true)fail(PEDANE.errOff);
  const done=applyPrinted(state,action as unknown as PrintedAction,now);detail='error' in done?fail(done.error):done.detail;break;
 }
 case 'pallet.blank':{
  if(state.palletCfg?.on!==true)fail(PEDANE.errOff);
  detail=applyBlank(state,now).detail;break;
 }
 // PEDANE (P6): Carica e Sposta verso una pedana in uscita passano da checkLoad (lib/pallets-load.ts): un iPad rimasto
 // indietro non carica un lotto bloccato (G19). La scansione che chiude il gesto è una riga pallet.read nello stesso salvataggio.
 case 'pallet.load':{
  if(state.palletCfg?.on!==true)fail(PEDANE.errOff);
  const snap=palletSnap(state);
  const loaded=applyLoad(state,action as unknown as LoadAction,now);const done='error' in loaded?fail(loaded.error):loaded;
  if(done.read)state.audit.push({id:id(),at:now,action:'pallet.read',detail:readDetail(done.read),...(context.actor?{actor:context.actor}:{})});
  detail=done.detail;stampGesture(state,snap,now);break;
 }
 case 'pallet.move':{
  if(state.palletCfg?.on!==true)fail(PEDANE.errOff);
  const snap=palletSnap(state);
  const move=action as unknown as MoveAction;const dst=state.pallets?.find(p=>p.c===move.to);
  if(dst?.s==='k'&&dst.o){const v=checkLoad(state,dst.o,move.from,today);if(v.esito!=='ok')fail(v.esito==='fermo'?`${PEDANE.stop}: ${v.why}`:v.why??PEDANE.notThat);}
  const moved=applyMove(state,move,now);const done='error' in moved?fail(moved.error):moved;
  if(done.read)state.audit.push({id:id(),at:now,action:'pallet.read',detail:readDetail(done.read),...(context.actor?{actor:context.actor}:{})});
  detail=done.detail;stampGesture(state,snap,now);break;
 }
 // Correzione 2 (17/12/2026, difetti 3, 9 e 11): «Non è così», OK e «Annulla l'ultima» (lib/pallets-move.ts) e le azioni
 // dell'ufficio (applyOffice in lib/pallets-move.ts) sono collegate; prima il server le rifiutava tutte. Prove: tests/pallets-corr2.test.ts.
 case 'pallet.fix':case 'pallet.confirm':case 'pallet.undo':{
  if(state.palletCfg?.on!==true)fail(PEDANE.errOff);
  const snap=palletSnap(state);
  const res=action.type==='pallet.fix'?applyFix(state,action as unknown as FixAction,now):action.type==='pallet.confirm'?applyConfirm(state,action as unknown as ConfirmAction):applyUndo(state,action as unknown as UndoAction,now);
  const done='error' in res?fail(res.error):res;
  if(done.read)state.audit.push({id:id(),at:now,action:'pallet.read',detail:readDetail(done.read),...(context.actor?{actor:context.actor}:{})});
  detail=done.detail;if(action.type!=='pallet.undo')stampGesture(state,snap,now);break;
 }
 case 'pallet.unload':case 'pallet.close':case 'pallet.cancel':case 'pallet.revive':{
  if(state.palletCfg?.on!==true)fail(PEDANE.errOff);
  const snap=palletSnap(state);
  const res=applyOffice(state,action as unknown as OfficeAction,now);detail='error' in res?fail(res.error):res.detail;stampGesture(state,snap,now);break;
 }
 default:fail('Operazione non riconosciuta.');
 }
 // PEDANE (P2, 15/12/2026): nascita automatica a fine produzione (lib/pallets-birth.ts); interruttore spento = niente.
 birthSync(state,action,{...context,now});
 // D2: dopo ogni operazione che può liberare o portare merce valida, gli ordini in attesa la prendono da soli.
 // I cartoni rotti decisi nella conferma restano fuori da sé: reservationIndex li conta finché non c'è lo scarto.
 if(ASSIGN_AFTER.has(action.type)||assignAfterTransfer)assignWaiting();
 // Revisione 89, terzo giro (D1): il segno st/sc si toglie dai lotti sbloccati (pedane accese).
 if(state.palletCfg?.on===true)palletsStornoTidy(state);
 // Collaudo 8, giro 3: dopo ogni azione il testo delle voci «annullato» si ricalcola da chi tiene il numero adesso.
 refreshAnnulled(state);
 for(const t of fixesDropped)detail+=`\nLista «Da correggere in TeamSystem» piena (${TS_FIXES_MAX} voci): è uscita la voce più vecchia, ancora aperta: «${t}». Controllala in TeamSystem.`;
 // Riassegnato tutto nello stesso evento: nessuna scelta da fare, né nel registro né nello storico.
 for(const n of pendingNotes)if(!orderChoicePending(n.order)){delete n.entry.choicePending;assigned[n.index]=assigned[n.index].replace(' (scelta del cliente da fare)','');}
 if(assigned.length)detail+=`\nOrdini: ${assigned.join('; ')}.`;
 // Un dettaglio oltre AUDIT_DETAIL_MAX va su più righe dello stesso evento: stessa operazione, ora e autore, id con lo stesso
 // inizio; i movimenti solo sulla prima. Si inseriscono dall'ultima alla prima, così la prima resta l'ultima voce dello stato.
 const parts=splitAuditDetail(detail);const eventId=id();const actor=context.actor?{actor:context.actor}:{};
 if(parts.length===1)state.audit.push({id:eventId,at:now,action:action.type,detail,...actor,...(moves.length?{moves}:{})});
 else for(let k=parts.length;k>=1;k--)state.audit.push({id:`${eventId}-${String(parts.length-k).padStart(2,'0')}`,at:now,action:action.type,detail:parts[k-1],...actor,...(k===1&&moves.length?{moves}:{})});validateState(state);return state;
}
/*
 * ===== Carichi: dall'ordine alla bolla (decisioni di Teo del 10/12/2026, docs/CARICHI.md) =====
 * Campi facoltativi, controlli di sola forma nello stato (checkCarichiData), regole nei comandi.
 */
/** Pedana dell'articolo (come labelFields): chiave assente = resta il salvato; null o '' = torna alla base 9 × 6. */
function palletFields(input:ProductInput,previous?:Product):Partial<ProductInput>{
 const out:Partial<ProductInput>={};
 const one=(key:'cartonsPerLayer'|'layersPerPallet',max:number,message:string)=>{
  const value=input[key]===undefined?previous?.[key]:input[key];
  if(value===undefined)return;
  if(value===null||(value as unknown)===''){out[key]=undefined;return;}
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<1||value>max)fail(message);
  out[key]=value;
 };
 one('cartonsPerLayer',99,'Cartoni per strato: un numero intero da 1 a 99, oppure vuoto per la regola di base 9 × 6.');
 one('layersPerPallet',30,'Strati per pedana: un numero intero da 1 a 30, oppure vuoto per la regola di base (6 strati).');
 return out;
}
/** Campi dei carichi del cliente: solo quelli presenti (gdo solo se true). */
function customerCarichiFields(input:CustomerInput):Pick<Customer,'phone'|'email'|'gdo'|'minResidualPercent'|'deliveryWindow'>{
 const out:Pick<Customer,'phone'|'email'|'gdo'|'minResidualPercent'|'deliveryWindow'>={};
 const textOf=(value:unknown,max:number,message:string):string=>{
  if(value===undefined||value===null||value==='')return '';
  if(typeof value!=='string'||value.trim().length>max)fail(message);
  return (value as string).trim();
 };
 const phoneMessage='Telefono: scrivi solo cifre, spazi e + ( ) . / -, almeno 6 cifre.';
 const phone=textOf(input.phone,40,phoneMessage);
 if(phone&&(!/^[0-9 +().\/-]+$/.test(phone)||(phone.match(/\d/g)??[]).length<6))fail(phoneMessage);
 if(phone)out.phone=phone;
 const emailMessage='Email: scrivi un indirizzo come nome@dominio.it.';
 const email=textOf(input.email,120,emailMessage);
 if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(email))fail(emailMessage);
 if(email)out.email=email;
 if(input.gdo!==undefined&&input.gdo!==null&&typeof input.gdo!=='boolean')fail('Cliente GDO: sì oppure no.');
 if(input.gdo===true)out.gdo=true;
 const residual=input.minResidualPercent;
 if(residual!==undefined&&residual!==null&&(residual as unknown)!==''){
  if(typeof residual!=='number'||!Number.isSafeInteger(residual)||residual<1||residual>100)fail('Vita residua minima: un numero intero da 1 a 100 (per cento), per esempio 70. Vuoto = nessun limite.');
  out.minResidualPercent=residual;
 }
 const deliveryWindow=textOf(input.deliveryWindow,60,'Orario di consegna: massimo 60 caratteri, per esempio 06:00-08:00.');
 if(deliveryWindow)out.deliveryWindow=deliveryWindow;
 return out;
}
/** Targa: maiuscole, senza spazi, punti e trattini, da 5 a 10 lettere e cifre; altrimenti null. */
export function normalizePlate(raw:unknown):string|null{
 if(typeof raw!=='string')return null;
 const plate=raw.toUpperCase().replace(/[\s.\-]/g,'');
 return /^[A-Z0-9]{5,10}$/.test(plate)?plate:null;
}
const ATP_MONTH=/^\d{4}-(0[1-9]|1[0-2])$/;
/** Controlli di un mezzo (vehicle.add e vehicle.update). self: il mezzo che si modifica (la sua targa non è un doppione). */
function normalizeVehicle(input:VehicleInput,vehicles:Vehicle[],self?:string):Omit<Vehicle,'id'|'active'>{
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Dati del mezzo mancanti o non validi.');
 const name=text(input.name,'Nome del mezzo',40);
 const plate=normalizePlate(input.plate)??fail('Targa: scrivi lettere e cifre senza spazi, per esempio AB123CD.');
 const same=vehicles.find(v=>v.id!==self&&v.plate===plate);
 if(same)fail(`La targa ${plate} è già del mezzo «${same.name}».`);
 if(typeof input.slots!=='number'||!Number.isSafeInteger(input.slots)||input.slots<1||input.slots>40)fail('Posti pedana: un numero intero da 1 a 40.');
 const atpClass=optionalText(input.atpClass,'Classe ATP',10).toUpperCase();
 if(atpClass&&!/^[A-Z]{2,4}$/.test(atpClass))fail('Classe ATP: scrivi la sigla dell’attestato, per esempio FRC.');
 const atpExpiry=input.atpExpiry===undefined||input.atpExpiry===null||input.atpExpiry===''?'':input.atpExpiry;
 if(atpExpiry&&(typeof atpExpiry!=='string'||!ATP_MONTH.test(atpExpiry)))fail('Scadenza ATP: scegli mese e anno, come sulla targhetta del mezzo.');
 const atpNumber=optionalText(input.atpNumber,'Numero dell’attestato ATP',40);
 const note=optionalText(input.note,'Note del mezzo',300);
 // CAMION (P10a): si salva solo il 3 (il 2 è il camion di prima) e solo la sponda presente.
 if(input.across!==undefined&&input.across!==null&&input.across!==2&&input.across!==3)fail('Pedane affiancate: 2 o 3.');
 if(input.lift!==undefined&&input.lift!==null&&typeof input.lift!=='boolean')fail('Sponda idraulica: sì o no.');
 return {name,plate,slots:input.slots,...(atpClass?{atpClass}:{}),...(atpNumber?{atpNumber}:{}),...(atpExpiry?{atpExpiry}:{}),...(note?{note}:{}),...(input.across===3?{across:3 as const}:{}),...(input.lift===true?{lift:true as const}:{})};
}
const vehicleSummary=(v:Pick<Vehicle,'name'|'plate'>)=>`${v.name} · ${v.plate}`;
const monthText=(month:string)=>month.split('-').reverse().join('/');
/** «ATP FRC fino a 03/2027», «ATP fino a 03/2027», «ATP FRC», «ATP non indicato». */
function vehicleAtpText(v:Pick<Vehicle,'atpClass'|'atpExpiry'>):string{
 if(!v.atpClass&&!v.atpExpiry)return 'ATP non indicato';
 return `ATP${v.atpClass?` ${v.atpClass}`:''}${v.atpExpiry?` fino a ${monthText(v.atpExpiry)}`:''}`;
}
const VEHICLE_FIELD_NAMES:Record<keyof Omit<Vehicle,'id'|'active'>,string>={name:'nome',plate:'targa',slots:'posti pedana',atpClass:'classe ATP',atpNumber:'numero dell’attestato ATP',atpExpiry:'scadenza ATP',note:'note',across:'pedane affiancate',lift:'sponda idraulica'};
function vehicleChanges(before:Vehicle,after:Omit<Vehicle,'id'|'active'>):string[]{
 // CAMION (P10a): pedane affiancate vuote = 2; sponda sì/no.
 const shown=(key:keyof typeof VEHICLE_FIELD_NAMES,value:unknown)=>key==='across'?String(value??2):key==='lift'?(value?'sì':'no'):value===undefined||value===''?'—':key==='atpExpiry'?monthText(String(value)):String(value);
 return (Object.keys(VEHICLE_FIELD_NAMES) as (keyof typeof VEHICLE_FIELD_NAMES)[]).filter(key=>(before[key]??'')!==(after[key]??'')).map(key=>key==='note'?'note cambiate':`${VEHICLE_FIELD_NAMES[key]} ${shown(key,before[key])} → ${shown(key,after[key])}`);
}
/** Impostazioni dei carichi: solo le chiavi presenti; null o '' toglie; false spegne gli interruttori. */
function carichiSettingsUpdate(current:CarichiSettings|undefined,input:CarichiSettingsInput,today:string,now:string):{next:CarichiSettings;changes:string[]}{
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Impostazione non valida.');
 const known=['hotOrderDays','requireColdChecks','requireDocNumber','epalValueCents','fullTraceSince','bolseqEnabled','tsCustomerCode','transportReason','footNotes','pickupKind','tsPriceEnabled','priceListNames','defaultPriceList','priceImportMap','carryEnabled','ordseqEnabled','autoUnload'] as const;
 const keys=Object.keys(input).filter(k=>(input as Record<string,unknown>)[k]!==undefined);
 if(keys.some(k=>!(known as readonly string[]).includes(k)))fail('Impostazione non valida.');
 if(!keys.length)fail('Nessuna impostazione da salvare.');
 const next:CarichiSettings={...(current??{})};const changes:string[]=[];
 const empty=(v:unknown)=>v===null||v==='';
 const yes=(v:boolean)=>v?'sì':'no';
 if(input.hotOrderDays!==undefined){
  if(empty(input.hotOrderDays))delete next.hotOrderDays;
  else{const d=input.hotOrderDays;if(typeof d!=='number'||!Number.isSafeInteger(d)||d<HOT_ORDER_DAYS_MIN||d>HOT_ORDER_DAYS_MAX)fail('Ordini chiusi a portata di mano: da 7 a 30 giorni.');next.hotOrderDays=d as number;}
  changes.push(`ordini chiusi a portata di mano ${next.hotOrderDays??HOT_ORDER_DAYS_DEFAULT} giorni`);
 }
 const toggle=(key:'requireColdChecks'|'requireDocNumber'|'bolseqEnabled'|'tsCustomerCode'|'tsPriceEnabled'|'carryEnabled'|'ordseqEnabled'|'autoUnload',name:string)=>{
  const v=input[key];if(v===undefined)return;
  if(!empty(v)&&typeof v!=='boolean')fail('Impostazione non valida.');
  if(v===true)next[key]=true;else delete next[key];
  changes.push(`${name} ${yes(v===true)}`);
 };
 toggle('requireColdChecks','controlli del freddo obbligatori');toggle('requireDocNumber','numero del documento obbligatorio');
 toggle('bolseqEnabled','file per TeamSystem (BOLSEQ)');toggle('tsCustomerCode','codici dei clienti uguali a TeamSystem');
 toggle('autoUnload','scarico automatico al numero del documento');
 // Listino (PR G): il prezzo verso TeamSystem resta spento fino al Test con Teo.
 toggle('tsPriceEnabled','prezzo del gestionale verso TeamSystem');
 // Data dell'accensione: resta quella della prima finché non si spegne; spento non c'è (come main).
 if(next.tsPriceEnabled!==true)delete next.tsPriceSince;else if(!next.tsPriceSince)next.tsPriceSince=now;
 // Riporti (PR F): spenti fino alle prove finali positive.
 toggle('carryEnabled','riporto al prossimo ordine');
 // File ORDSEQ (pezzo F12): spento fino al Test in TeamSystem con Teo.
 toggle('ordseqEnabled','file ORDSEQ per TeamSystem (ordini)');
 if(input.epalValueCents!==undefined){
  if(empty(input.epalValueCents))delete next.epalValueCents;
  else{const c=input.epalValueCents;if(typeof c!=='number'||!Number.isSafeInteger(c)||c<0||c>100_000)fail('Valore di un’EPAL: da 0 a 1.000 euro.');next.epalValueCents=c as number;}
  changes.push(`valore di un’EPAL ${next.epalValueCents===undefined?'non indicato':`${(next.epalValueCents/100).toFixed(2).replace('.',',')} €`}`);
 }
 if(input.fullTraceSince!==undefined){
  if(empty(input.fullTraceSince))delete next.fullTraceSince;
  else{const d=date(input.fullTraceSince,'Da quando tutte le uscite passano dal gestionale');if(d>today)fail('La data non può essere dopo oggi.');next.fullTraceSince=d;}
  changes.push(next.fullTraceSince?`tutte le uscite dal gestionale dal ${next.fullTraceSince.split('-').reverse().join('/')}`:'data delle uscite tutte dal gestionale tolta');
 }
 if(input.transportReason!==undefined){
  const t=optionalText(input.transportReason,'Causale del trasporto',60);if(t)next.transportReason=t;else delete next.transportReason;
  changes.push(`causale del trasporto «${next.transportReason??'Vendita'}»${next.transportReason?'':' (di base)'}`);
 }
 if(input.footNotes!==undefined){
  const t=optionalText(input.footNotes,'Note in fondo al documento',300);if(t)next.footNotes=t;else delete next.footNotes;
  changes.push(next.footNotes?`note in fondo al documento «${next.footNotes}»`:'note in fondo al documento di base');
 }
 if(input.pickupKind!==undefined){
  if(empty(input.pickupKind))delete next.pickupKind;
  else if(input.pickupKind==='DDT'||input.pickupKind==='FA')next.pickupKind=input.pickupKind;
  else fail('Documento per chi ritira: DDT oppure fattura accompagnatoria.');
  changes.push(`documento per chi ritira: ${DOC_KIND_NAMES[next.pickupKind??'FA']}${next.pickupKind?'':' (di base)'}`);
 }
 // Listino (PR G): nomi dei listini e listino predefinito sono dati, scritti qui e mai nel codice.
 if(input.priceListNames!==undefined){
  if(empty(input.priceListNames))delete next.priceListNames;
  else{
   const raw=input.priceListNames;if(!raw||typeof raw!=='object'||Array.isArray(raw))fail('Nomi dei listini non validi.');
   const names:Partial<Record<PriceListKey,string>>={...(next.priceListNames??{})};
   for(const [k,v] of Object.entries(raw as Record<string,unknown>)){const key=priceListKey(k);const t=optionalText(v,`Nome del listino ${key}`,40);if(t)names[key]=t;else delete names[key];}
   if(Object.keys(names).length)next.priceListNames=names;else delete next.priceListNames;
  }
  changes.push('nomi dei listini aggiornati');
 }
 if(input.defaultPriceList!==undefined){
  if(empty(input.defaultPriceList))delete next.defaultPriceList;
  else{const n=input.defaultPriceList;if(typeof n!=='number'||!Number.isSafeInteger(n)||n<1||n>8)fail('Listino predefinito: un numero da 1 a 8.');next.defaultPriceList=n as number;}
  changes.push(`listino predefinito ${next.defaultPriceList??DEFAULT_PRICE_LIST}${next.defaultPriceList?'':' (di base)'}`);
 }
 if(input.priceImportMap!==undefined){
  if(empty(input.priceImportMap))delete next.priceImportMap;
  else{
   const raw=input.priceImportMap;if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length>30)fail('Colonne del file del listino non valide.');
   const map:Record<string,string>={};
   for(const [k,v] of Object.entries(raw as Record<string,unknown>)){if(!/^[A-Za-z0-9]{1,40}$/.test(k))fail('Colonne del file del listino non valide.');const t=optionalText(v,'Colonna del file del listino',120);if(t)map[k]=t;}
   if(Object.keys(map).length)next.priceImportMap=map;else delete next.priceImportMap;
  }
  changes.push('colonne del file del listino ricordate');
 }
 return {next,changes};
}
/** Rif. ordine del cliente da un comando: numero vuoto = nessun riferimento; data facoltativa, vera, non dopo oggi. */
function customerRefInput(raw:unknown,today:string):CustomerRef|undefined{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))fail('Riferimento dell’ordine del cliente non valido.');
 const r=raw as {number?:unknown;date?:unknown};
 if(r.number===undefined||r.number===null||r.number==='')return undefined;
 const number=text(r.number,'Riferimento dell’ordine del cliente',40);
 if(r.date===undefined||r.date===null||r.date==='')return {number};
 const day=date(r.date,'Data dell’ordine del cliente');
 if(day>today)fail('La data dell’ordine del cliente non può essere dopo oggi.');
 return {number,date:day};
}
/** «4500012345 del 05/12/2026» oppure solo il numero. */
export function customerRefText(ref:CustomerRef):string{return `${ref.number}${ref.date?` del ${ref.date.split('-').reverse().join('/')}`:''}`;}
/* ===== Pedane dell'ordine (configuratore, 11/12/2026) ===== */
/**
 * Decisione di Teo dell'11/12/2026: «metti il configuratore di pedane quando fai l'ordine. per esempio se è un misto
 * metti quali prodotti metti o solo il codice che lo trova». Le pedane si scelgono per articolo e senza lotto; i lotti
 * li mette il FEFO quando si stampa (lib/pallet-config.ts). Nessun movimento, nessuna prenotazione cambiata.
 */
/** Cartoni da mettere sulle pedane, per articolo e in ordine di codice. */
export type OrderPalletNeed=Map<string,{code:string;cartons:number;loose:number}>;
/** Un problema delle pedane: pallet = numero della pedana (da 1), assente per i problemi dell'ordine intero. */
export type OrderPalletProblem={pallet?:number;text:string};
/** Regola della pedana dell'articolo: uguale a palletRule di lib/pallet-plan.ts (qui per non fare un giro di import). */
function palletRuleOf(p:Pick<Product,'cartonsPerLayer'|'layersPerPallet'>):{perLayer:number;layers:number}{
 const ok=(v:unknown,max:number):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=1&&v<=max;
 return {perLayer:ok(p.cartonsPerLayer,99)?p.cartonsPerLayer:DEFAULT_CARTONS_PER_LAYER,layers:ok(p.layersPerPallet,30)?p.layersPerPallet:DEFAULT_LAYERS_PER_PALLET};
}
/** Cartoni pieni e sciolti di una quantità: uguale a cartonsOf di lib/pallet-plan.ts. */
function palletCartonsOf(p:Pick<Product,'unit'|'unitsPerBox'>,quantity:number):{cartons:number;loose:number}{
 return p.unit==='CRT'||p.unitsPerBox<=1?{cartons:quantity,loose:0}:{cartons:Math.floor(quantity/p.unitsPerBox),loose:quantity%p.unitsPerBox};
}
/** Codice scritto a mano: spazi tolti, maiuscole e minuscole uguali. */
const palletCodeKey=(v:string)=>v.replace(/\s+/g,'').toUpperCase();
/**
 * Cartoni ancora da spedire per articolo: righe aperte (richiesto − partito) e da produrre, riga per riga con la regola di
 * cartonsOf (in un cartone c'è un lotto solo). Con il pronto contano le righe del pronto, senza da produrre: è la regola di
 * orderPalletsInfo e dell'uscita (lib/pallet-config.ts), così le pedane salvate su un pronto ridotto non sono da rifare.
 * Gli sciolti fuori cartone non vanno sulle pedane: la finestra li avvisa.
 */
export function orderPalletNeed(state:Pick<State,'products'|'lots'>,order:Pick<Order,'lines'|'toProduce'>&Partial<Pick<Order,'status'|'prepared'>>):OrderPalletNeed{
 const products=new Map(state.products.map(p=>[p.id,p]));const lots=new Map(state.lots.map(l=>[l.id,l]));
 const sums=new Map<string,{code:string;cartons:number;loose:number}>();
 const add=(productId:string|undefined,quantity:number)=>{
  const p=productId?products.get(productId):undefined;if(!p||!(quantity>0))return;
  const c=palletCartonsOf(p,quantity);const row=sums.get(p.id)??{code:p.code,cartons:0,loose:0};row.cartons+=c.cartons;row.loose+=c.loose;sums.set(p.id,row);
 };
 if(order.status==='prepared'&&order.prepared)for(const l of order.prepared.lines)add(lots.get(l.lotId)?.productId,l.quantity);
 else{
  for(const l of order.lines??[])add(lots.get(l.lotId)?.productId,l.quantity-l.shipped);
  for(const x of order.toProduce??[])add(x.productId,x.quantity);
 }
 return new Map([...sums].sort((a,b)=>a[1].code.localeCompare(b[1].code)));
}
/**
 * Controllo delle pedane scritte: pedane normalizzate (articolo trovato per productId o per codice esatto, cartoni dello
 * stesso articolo sulla stessa pedana sommati) e problemi, con i testi del server. all = false si ferma al primo.
 */
export function orderPalletProblems(state:Pick<State,'products'>,need:OrderPalletNeed,input:unknown,all=true):{pallets:OrderPallet[];problems:OrderPalletProblem[]}{
 const problems:OrderPalletProblem[]=[];const pallets:OrderPallet[]=[];const out={pallets,problems};
 const done=()=>!all&&problems.length>0;
 const isObj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
 if(!Array.isArray(input)||!input.every(p=>isObj(p)&&Array.isArray(p.items)&&(p.items as unknown[]).every(isObj))){problems.push({text:'Pedane non valide.'});return out;}
 if(input.length>ORDER_PALLETS_MAX){problems.push({text:`Al massimo ${ORDER_PALLETS_MAX} pedane per ordine.`});return out;}
 const list=input as {items:{productId?:unknown;code?:unknown;cartons?:unknown}[]}[];
 list.forEach((p,i)=>{if(p.items.length>PALLET_ITEMS_MAX)problems.push({pallet:i+1,text:`Pedana ${i+1}: al massimo ${PALLET_ITEMS_MAX} articoli.`});});
 if(problems.length)return out;
 const byId=new Map(state.products.map(p=>[p.id,p]));const byCode=new Map(state.products.map(p=>[palletCodeKey(p.code),p]));
 items:for(let i=0;i<list.length;i++){
  const into:OrderPallet={items:[]};pallets.push(into);
  for(const it of list[i].items){
   if(done())break items;
   const p=(typeof it.productId==='string'?byId.get(it.productId):undefined)??(typeof it.code==='string'?byCode.get(palletCodeKey(it.code)):undefined);
   if(!p){problems.push({pallet:i+1,text:`Pedana ${i+1}: articolo «${typeof it.code==='string'?it.code.trim():typeof it.productId==='string'?it.productId:''}» non trovato. Scrivi il codice esatto.`});continue;}
   if(!need.has(p.id)){problems.push({pallet:i+1,text:`Pedana ${i+1}: ${p.code} non è in questo ordine.`});continue;}
   if(typeof it.cartons!=='number'||!Number.isSafeInteger(it.cartons)||it.cartons<1){problems.push({pallet:i+1,text:`Pedana ${i+1}: cartoni di ${p.code} da 1 in su.`});continue;}
   const same=into.items.find(x=>x.productId===p.id);if(same)same.cartons+=it.cartons;else into.items.push({productId:p.id,cartons:it.cartons});
  }
 }
 if(done())return out;
 list.forEach((p,i)=>{if(!p.items.length)problems.push({pallet:i+1,text:`Pedana ${i+1} è vuota: toglila o mettici dei cartoni.`});});
 if(done())return out;
 const base=new Set<number>();
 pallets.forEach((p,i)=>{
  const rules=p.items.map(x=>({code:byId.get(x.productId)!.code,...palletRuleOf(byId.get(x.productId)!)}));
  const other=rules.find(r=>r.perLayer!==rules[0].perLayer);
  if(other){base.add(i);problems.push({pallet:i+1,text:`Base diversa: ${rules[0].code} ha ${rules[0].perLayer} cartoni per strato, ${other.code} ne ha ${other.perLayer}. Mettili su pedane separate.`});}
 });
 if(done())return out;
 pallets.forEach((p,i)=>{
  if(!p.items.length||base.has(i))return;
  const rules=p.items.map(x=>palletRuleOf(byId.get(x.productId)!));const perLayer=rules[0].perLayer;const layers=Math.min(...rules.map(r=>r.layers));
  const total=p.items.reduce((t,x)=>t+x.cartons,0);
  if(total>perLayer*layers)problems.push({pallet:i+1,text:`Pedana ${i+1}: ${total} cartoni, il massimo è ${perLayer*layers} (${perLayer} × ${layers}).`});
 });
 if(done())return out;
 const placed=new Map<string,number>();for(const p of pallets)for(const x of p.items)placed.set(x.productId,(placed.get(x.productId)??0)+x.cartons);
 for(const [productId,n] of need){const left=n.cartons-(placed.get(productId)??0);if(left>0){problems.push({text:`Mancano ${left} CRT di ${n.code}: non sono su nessuna pedana.`});if(done())return out;}}
 for(const [productId,n] of need){const over=(placed.get(productId)??0)-n.cartons;if(over>0){problems.push({text:`Pedane: ${over} CRT di ${n.code} in più dell'ordine. Togli ${over} CRT.`});if(done())return out;}}
 return out;
}
/** Pedane scritte → pedane normalizzate, oppure il PRIMO errore (testi di regole_dominio V2 2). */
export function checkOrderPallets(state:Pick<State,'products'>,need:OrderPalletNeed,input:unknown):OrderPallet[]{
 const {pallets,problems}=orderPalletProblems(state,need,input,false);
 if(problems.length)fail(problems[0].text);
 return pallets;
}
/**
 * «3 (2 intere + 1 mista da 36)»; con withItems le miste dicono cosa c'è: «… 1 mista da 36: 101 × 18, 102 × 18».
 * Intera = un articolo con tutti i cartoni della sua pedana; «1 da 42» = un articolo con meno cartoni.
 */
export function orderPalletsText(state:Pick<State,'products'>,pallets:OrderPallet[],withItems=false):string{
 const products=new Map(state.products.map(p=>[p.id,p]));let full=0;const others:string[]=[];
 for(const p of pallets){
  const total=p.items.reduce((t,x)=>t+x.cartons,0);
  if(p.items.length===1){const pr=products.get(p.items[0].productId);const r=palletRuleOf(pr??{});if(total===r.perLayer*r.layers)full++;else others.push(`1 da ${total}`);continue;}
  others.push(`1 mista da ${total}${withItems?`: ${p.items.map(x=>`${products.get(x.productId)?.code??'articolo'} × ${x.cartons}`).join(', ')}`:''}`);
 }
 const parts=[...(full?[`${full} ${full===1?'intera':'intere'}`]:[]),...others];
 return `${pallets.length}${parts.length?` (${parts.join(' + ')})`:''}`;
}
/**
 * Numero di DDT o fattura come lo dà TeamSystem, normalizzato per i doppioni: senza spazi né «n.»/«N°» davanti,
 * maiuscole, senza zeri iniziali; «128/2026» = «128» (l'anno non fa parte del numero), «128/A» resta. Altrimenti null.
 */
/** Numero del documento senza «n.», «nr», «N°» davanti e senza spazi: lo leggono normalizeDocNumber e docYearCheck. */
function docNumberBare(raw:unknown):string{return String(raw??'').trim().replace(/^(?:n\s*[.°º]|nr\.?)\s*/i,'').replace(/\s+/g,'');}
export function normalizeDocNumber(raw:unknown):string|null{
 if(typeof raw==='number'&&Number.isSafeInteger(raw))raw=String(raw);
 if(typeof raw!=='string')return null;
 let s=docNumberBare(raw).toUpperCase();
 const year=/^(\d+)\/\d{4}$/.exec(s);if(year)s=year[1];
 const m=/^(\d+)(\/[A-Z0-9]+)?$/.exec(s);if(!m)return null;
 const number=m[1].replace(/^0+/,'');if(!number)return null;
 const out=number+(m[2]??'');
 return /^[0-9]{1,9}(\/[A-Z0-9]{1,6})?$/.test(out)?out:null;
}
/** Serie e anno dei doppioni: 'D|2026' per i DDT, 'F|2026' per le fatture accompagnatorie. */
export function docSeriesKey(kind:DocKind,day:string):string{return `${kind==='DDT'?'D':'F'}|${day.slice(0,4)}`;}
/**
 * Il documento scritto (tipo, numero, data) sostituisce quello salvato? Sì se cambia il numero, il tipo o l'anno: è la
 * stessa regola di ts.issue (un altro giorno dello stesso anno è una conferma). Data vuota: contano numero e tipo. Serve per
 * mostrare «Il numero di prima non è di questo ordine» anche quando cambia solo il tipo (collaudo 3, 14/12).
 */
export function docReplaces(previous:{kind:DocKind;number:string;date:string}|undefined,kind:DocKind,number:string,day:string):boolean{
 const num=normalizeDocNumber(number);if(!previous||!num)return false;
 return num!==previous.number||(Boolean(day)&&docSeriesKey(kind,day)!==docSeriesKey(previous.kind,previous.date))||(!day&&kind!==previous.kind);
}
/** «DDT 128 del 11/12/2026», «Fattura accompagnatoria 45 del 11/12/2026». */
export function docReference(doc:{kind:DocKind;number:string;date:string}):string{return `${DOC_KIND_NAMES[doc.kind]} ${doc.number} del ${doc.date.split('-').reverse().join('/')}`;}
/** Riferimento unico di un'uscita senza numero: «DDT da numerare · ordine 90B910BE · uscita 2». */
export function docPendingReference(kind:DocKind,orderId:string,n:number):string{return `${DOC_KIND_NAMES[kind]} da numerare · ordine ${orderId.slice(0,8).toUpperCase()} · uscita ${n}`;}
/** Ultimo giorno del mese di scadenza dell'ATP: '2027-03' → '2027-03-31'. */
export function atpExpiryDay(month:string):string{const [y,m]=month.split('-').map(Number);return new Date(Date.UTC(y,m,0)).toISOString().slice(0,10);}
export type AtpStatus='ok'|'soon60'|'soon30'|'expired'|'missing';
/** Stato dell'ATP al giorno day: oltre 60 giorni ok; 31–60 soon60; 0–30 soon30; fine mese passata expired; senza scadenza missing. */
export function atpStatus(vehicle:{atpExpiry?:string},day:string):AtpStatus{
 if(!vehicle.atpExpiry||!ATP_MONTH.test(vehicle.atpExpiry))return 'missing';
 const left=Math.round((Date.parse(atpExpiryDay(vehicle.atpExpiry)+'T00:00:00Z')-Date.parse(day+'T00:00:00Z'))/86_400_000);
 return left<0?'expired':left<=30?'soon30':left<=60?'soon60':'ok';
}
/** Giorni in cui gli ordini chiusi restano nello stato operativo: 7–30, altrimenti 14 (HOT_ORDER_DAYS_DEFAULT). */
export function hotOrderDaysOf(state:Pick<State,'carichi'>):number{
 const d=state.carichi?.hotOrderDays;
 return typeof d==='number'&&Number.isSafeInteger(d)&&d>=HOT_ORDER_DAYS_MIN&&d<=HOT_ORDER_DAYS_MAX?d:HOT_ORDER_DAYS_DEFAULT;
}
/** Gradi con al più un decimale, da −60 a +60, arrotondati ai decimi; altrimenti undefined. */
export function tenths(value:unknown):number|undefined{
 if(typeof value!=='number'||!Number.isFinite(value)||value<-60||value>60)return undefined;
 const scaled=value*10;if(Math.abs(scaled-Math.round(scaled))>1e-6)return undefined;
 return Math.round(scaled)/10||0;
}
/** «−21,5 °C» (meno tipografico U+2212, virgola), «+3,0 °C», «0,0 °C». */
export function tempText(value:number):string{return `${value<0?'−':value>0?'+':''}${Math.abs(value).toFixed(1).replace('.',',')} °C`;}
/**
 * Controlli dei dati dei carichi (solo se il campo c'è, mai riferimenti incrociati): tipi e minimi, nient'altro.
 * Solo la forma (PC reparto, 11/12/2026): un limite di quantità qui renderebbe non valido lo stato intero e fermerebbe
 * tutti i salvataggi, anche le chiusure del ponte (come il 30/11). I limiti stanno nelle azioni, che rifiutano con un
 * messaggio; il peso lo guardano avviso e valvole.
 */
function checkCarichiData(state:State):void{
 const bad=(what:string):never=>fail(`Archivio non valido: ${what}.`);
 const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
 // Intero sicuro ≥ min, senza massimo; il saldo EPAL è un intero sicuro qualsiasi (min = MIN_SAFE_INTEGER).
 const int=(v:unknown,min:number)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min;
 const str=(v:unknown)=>typeof v==='string';
 const optStr=(v:unknown)=>v===undefined||str(v);
 const optInt=(v:unknown,min:number)=>v===undefined||int(v,min);
 const optTrue=(v:unknown)=>v===undefined||v===true;
 const optBool=(v:unknown)=>v===undefined||typeof v==='boolean';
 const optTemp=(v:unknown)=>v===undefined||(typeof v==='number'&&Number.isFinite(v));
 const kind=(v:unknown)=>v==='DDT'||v==='FA';
 // F6: Move.day (data del documento dello scarico al numero) solo come AAAA-MM-GG.
 for(const a of state.audit)for(const m of a.moves??[])if(m.day!==undefined&&(typeof m.day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(m.day)))bad('movimenti dello storico');
 for(const p of state.products){
  for(const v of [p.cartonsPerLayer,p.layersPerPallet])if(v!==undefined&&v!==null&&!int(v,1))bad('pedana di un articolo');
 }
 if(state.vehicles!==undefined){
  if(!Array.isArray(state.vehicles))bad('mezzi');
  for(const v of state.vehicles as unknown[]){
   if(!obj(v)||!str(v.id)||!v.id||!str(v.name)||!str(v.plate)||!int(v.slots,1)||typeof v.active!=='boolean')bad('mezzi');
   const x=v as Record<string,unknown>;
   if(!optStr(x.atpClass)||!optStr(x.atpNumber)||!optStr(x.atpExpiry)||!optStr(x.note))bad('mezzi');
  }
 }
 if(state.epal!==undefined){
  if(!obj(state.epal))bad('saldi EPAL');
  for(const e of Object.values(state.epal as Record<string,unknown>))if(!obj(e)||!int(e.balance,Number.MIN_SAFE_INTEGER)||!str(e.firstAt)||!str(e.lastAt)||!optTrue(e.started))bad('saldi EPAL');
 }
 if(state.docIndex!==undefined){
  if(!obj(state.docIndex))bad('numeri dei documenti');
  for(const list of Object.values(state.docIndex as Record<string,unknown>))if(!Array.isArray(list)||!list.every(str))bad('numeri dei documenti');
 }
 if(state.docWhere!==undefined){
  // Collaudo 8, giro 2: chiave «D|2026|128» (serie, anno e numero), come la scrive setDocWhere.
  if(!obj(state.docWhere)||Object.keys(state.docWhere).length>DOC_WHERE_MAX||!Object.keys(state.docWhere).every(k=>/^[DF]\|\d{4}\|[^|]{1,20}$/.test(k)))bad('numeri dei documenti');
  for(const v of Object.values(state.docWhere as Record<string,unknown>))if(typeof v!=='string'||v.length>400)bad('numeri dei documenti');
 }
 if(state.docsPending!==undefined){
  if(!Array.isArray(state.docsPending))bad('documenti da numerare');
  for(const d of state.docsPending as unknown[])if(!obj(d)||!str(d.orderId)||!int(d.n,1)||!str(d.at)||!str(d.customer)||!kind(d.kind))bad('documenti da numerare');
 }
 if(state.loadPrints!==undefined){
  const lp=state.loadPrints as unknown as Record<string,unknown>;
  if(!obj(lp)||!obj(lp.plans)||!obj(lp.sheets))bad('stampe dei carichi');
  for(const v of Object.values(lp.plans as Record<string,unknown>))if(!obj(v)||!str(v.code)||!str(v.at))bad('stampe dei carichi');
  for(const v of Object.values(lp.sheets as Record<string,unknown>))if(!obj(v)||!str(v.code)||!str(v.at)||!str(v.plan)||!int(v.n,1)||!int(v.docs,0))bad('stampe dei carichi');
 }
 if(state.tsFixes!==undefined){
  if(!Array.isArray(state.tsFixes))bad('da correggere in TeamSystem');
  // Collaudo 8, giro 2: solo i tipi di voce che il gestionale conosce (il Record obbliga ad aggiungere qui un tipo nuovo).
  const kinds:Record<TsFixKind,true>={annullato:true,spostato:true,'partito-diverso':true,reso:true,'non-riuscita':true};
  // Collaudo 8, giro 3: il fatto della voce «annullato», facoltativo (main lo ignora).
  // Collaudo 9, giro 1: data vera, numero come lo scrive normalizeDocNumber, chiave del documento non vuota (nessun tetto:
  // cliente e indirizzo di un ordine non ne hanno), ordini senza doppioni, nessuna chiave in più, solo sulle voci «annullato».
  const strs=(v:unknown,min:number)=>Array.isArray(v)&&v.length>=min&&v.length<=ANNULLED_ORDERS_MAX&&new Set(v).size===v.length&&v.every(x=>str(x)&&x.length>0&&x.length<=80);
  const realDay=(v:unknown)=>{if(!str(v)||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const [y,m,d]=v.split('-').map(Number);const t=new Date(Date.UTC(y,m-1,d));return t.getUTCFullYear()===y&&t.getUTCMonth()===m-1&&t.getUTCDate()===d;};
  const annKeys=new Set(['kind','number','date','doc','orders','how','held','notOurs']);
  const ann=(a:unknown)=>a===undefined||(obj(a)&&Object.keys(a).every(k=>annKeys.has(k))&&kind(a.kind)&&str(a.number)&&normalizeDocNumber(a.number)===a.number&&realDay(a.date)&&str(a.doc)&&a.doc.length>0&&strs(a.orders,1)&&(a.how==='pronto'||a.how==='passaggio'||a.how==='tutto')&&(a.held===undefined||strs(a.held,0))&&(a.notOurs===undefined||a.notOurs===true));
  for(const f of state.tsFixes as unknown[])if(!obj(f)||!str(f.id)||!str(f.at)||!str(f.kind)||!Object.hasOwn(kinds,f.kind as string)||!str(f.text)||!optStr(f.customer)||!optStr(f.orderId)||!optStr(f.doc)||!ann(f.ann)||(f.ann!==undefined&&f.kind!=='annullato'))bad('da correggere in TeamSystem');
 }
 if(state.carichi!==undefined){
  const c=state.carichi as unknown;
  if(!obj(c)||!optInt(c.hotOrderDays,1)||!optBool(c.requireColdChecks)||!optBool(c.requireDocNumber)||!optBool(c.bolseqEnabled)||!optBool(c.ordseqEnabled)||!optBool(c.tsCustomerCode)||!optBool(c.autoUnload)||!optInt(c.epalValueCents,0)||!optStr(c.fullTraceSince)||!optStr(c.tsPriceSince)||!optStr(c.transportReason)||!optStr(c.footNotes)||(c.pickupKind!==undefined&&!kind(c.pickupKind)))bad('impostazioni dei carichi');
 }
 const checkLoad=(l:unknown)=>{
  if(!obj(l))return false;
  return optInt(l.pallets,0)&&optInt(l.epalOut,0)&&optInt(l.epalIn,0)&&optInt(l.stop,1)&&optTemp(l.tempC)&&optTemp(l.tempC2)&&optTemp(l.tempBoxC)
   &&[l.vehicleId,l.vehicleName,l.plate,l.atpClass,l.atpExpiry,l.driver,l.qaName,l.day,l.time].every(v=>optStr(v))&&[l.clean,l.receipt,l.fridgeSeen,l.nc].every(optTrue);
 };
 for(const order of state.orders){
  const o=order as unknown as Record<string,unknown>;
  if(o.customerRef!==undefined){const r=o.customerRef;if(!obj(r)||!str(r.number)||!optStr(r.date))bad('riferimento del cliente di un ordine');}
  // Pedane scelte e arrivo dell'ordine (configuratore, 11/12/2026): solo la forma, nessun massimo.
  if(o.pallets!==undefined){
   if(!Array.isArray(o.pallets))bad('pedane di un ordine');
   for(const p of o.pallets as unknown[]){
    if(!obj(p)||!Array.isArray(p.items))bad('pedane di un ordine');
    for(const x of (p as {items:unknown[]}).items)if(!obj(x)||!str(x.productId)||!int(x.cartons,1))bad('pedane di un ordine');
   }
  }
  if(o.createdAt!==undefined&&!str(o.createdAt))bad('data di arrivo di un ordine');
  // Documento in TeamSystem (regole dei carichi, 11/12/2026): solo la forma.
  if(o.ts!==undefined){const t=o.ts;if(!obj(t)||!int(t.n,1)||!str(t.ref)||!kind(t.kind)||![t.sentAt,t.number,t.date,t.issuedAt,t.sig].every(optStr)||(t.source!==undefined&&t.source!=='xml'&&t.source!=='mano')||(t.via!==undefined&&t.via!=='ordseq')||(t.orders!==undefined&&(!Array.isArray(t.orders)||!t.orders.every(str)))||(t.departed!==undefined&&(!Array.isArray(t.departed)||!t.departed.every(str))))bad('documento in TeamSystem di un ordine');}
  if(o.plan!==undefined){
   const p=o.plan;
   if(!obj(p)||!str(p.day)||!str(p.at)||!optStr(p.vehicleId)||!optInt(p.stop,1))bad('piano di carico di un ordine');
   const d=(p as Record<string,unknown>).doc;if(d!==undefined&&(!obj(d)||!kind(d.kind)||!str(d.number)||!str(d.date)))bad('piano di carico di un ordine');
  }
  for(const p of [order.prepared,...(Array.isArray(order.documents)?order.documents.map(d=>d?.prepared):[])])if(p&&(p as {pallets?:unknown}).pallets!==undefined&&!int((p as {pallets?:unknown}).pallets,0))bad('dati della partenza');
  for(const doc of Array.isArray(order.documents)?order.documents:[]){
   const d=doc as unknown as Record<string,unknown>;
   if(d.doc!==undefined){const x=d.doc;if(!obj(x)||!kind(x.kind)||!optStr(x.number)||!str(x.date)||!optTrue(x.shared))bad('dati della partenza');}
   if(d.load!==undefined&&!checkLoad(d.load))bad('dati della partenza');
   if(!optStr(d.tsRef))bad('dati della partenza');
   if(d.failed!==undefined){const f=d.failed;if(!obj(f)||!str(f.at)||!str(f.reason))bad('dati della partenza');}
   // F7: «Merce non partita», solo la forma.
   if(d.late!==undefined){const x=d.late;if(!obj(x)||!str(x.at)||typeof x.day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x.day)||(x.where!=='cella'&&x.where!=='camion')||!str(x.reason))bad('dati della partenza');}
   if(d.notLeft!==undefined){const x=d.notLeft;if(!obj(x)||!str(x.at)||!str(x.reason))bad('dati della partenza');}
   if(d.returned!==undefined){if(!Array.isArray(d.returned))bad('dati della partenza');for(const r of d.returned as unknown[])if(!obj(r)||!str(r.lotId)||!int(r.quantity,0))bad('dati della partenza');}
   if(d.swaps!==undefined){
    if(!Array.isArray(d.swaps))bad('dati della partenza');
    for(const w of d.swaps as unknown[])if(!obj(w)||!str(w.at)||!str(w.fromLotId)||!str(w.toLotId)||!int(w.quantity,1)||!str(w.reason)||!str(w.responsible))bad('dati della partenza');
   }
  }
 }
}
/*
 * ===== Regole dei carichi (pezzo regole-carichi, 11/12/2026) =====
 * Flusso di Teo: pronto → «Passa a TeamSystem» (ts.send) → l'amministrazione emette → numero e data nel gestionale
 * (ts.issue) → solo allora la partenza scarica il magazzino. Testi in docs/CARICHI.md.
 */
/**
 * Impronta del pronto per il documento in TeamSystem: codice del foglio del pronto (righe e quantità) più le pedane.
 * Se cambia dopo l'emissione, la partenza aspetta che l'amministrazione confermi il documento corretto.
 */
export function orderTsSig(order:Order):string{
 const p=order.prepared;
 if(!p)return `${orderSheetCode(order)}|`;
 return `${sheetCodeOf(order.id,p.n,p.lines.map(l=>({lotId:l.lotId,quantity:l.quantity})))}|${p.pallets??''}`;
}
/** Pedane contate al pronto: assente = non dette; altrimenti un intero da 0 a 99. */
function preparedPalletsInput(value:unknown):number|undefined{
 if(value===undefined||value===null)return undefined;
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0||value>99)fail('Pedane: un numero intero da 0 a 99.');
 return value as number;
}
const dmy=(day:string)=>day.split('-').reverse().join('/');
const WEEKDAYS=['domenica','lunedì','martedì','mercoledì','giovedì','venerdì','sabato'];
/** «giovedì 11/12/2026». */
const dayName=(day:string)=>`${WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()]} ${dmy(day)}`;
/** Numeri con il meno tipografico: «−2». */
const signed=(n:number)=>n<0?`−${-n}`:String(n);
/** Primi 8 caratteri dell'ordine, maiuscoli: «90B910BE». */
const shortOrderId=(id:string)=>id.slice(0,8).toUpperCase();
/** Parole del documento con l'articolo giusto: il DDT, la fattura accompagnatoria. */
function docWords(kind:DocKind){
 return kind==='DDT'
  ?{name:'DDT',il:'il',Il:'Il',del:'del',emesso:'emesso',registrato:'registrato',lo:'alo'}
  :{name:'fattura accompagnatoria',il:'la',Il:'La',del:'della',emesso:'emessa',registrato:'registrata',lo:'ala'};
}
/** «DDT 128 del 11/12/2026» di un documento in TeamSystem (minuscolo per la fattura, dentro una frase). */
function tsDocName(ts:Pick<OrderTs,'kind'|'number'|'date'>):string{return `${docWords(ts.kind).name} ${ts.number??''} del ${dmy(ts.date??'')}`;}
const DOC_NUMBER_TEXT='Numero del documento: scrivi il numero di TeamSystem, per esempio 128 oppure 128/A.';
/** Correzione giro 1 (osservatore T3): «31/2025» con la data del 2026 finirebbe nella serie sbagliata, in silenzio. */
function docYearCheck(raw:unknown,day:string):void{
 // Osservatore, giro 2: il controllo guarda il testo senza spazi («31 / 2025» come «31/2025»), come normalizeDocNumber.
 const m=/\/(\d{4})$/.exec(docNumberBare(raw));
 if(m&&m[1]!==day.slice(0,4))fail(`«${String(raw).trim()}» ha l’anno ${m[1]}, ma la data del documento è del ${day.slice(0,4)}: controlla numero e data.`);
 // «31/25» con la data del 2026: due cifre dell'anno prima o dopo sembrano l'anno, non una serie; si rifiuta. «31/26» resta la
 // serie 26 (com'era): prova «osservatore T3» in tests/pallets-confirm.test.ts. Collaudo del 15/12/2026: anche un anno più
 // lontano, fino a 10 anni prima («31/24», «31/21» con la data del 2026), è l'anno e non una serie (tests/doc-year.test.ts).
 // Revisione del reparto del 17/12/2026: il controllo legge il numero come normalizeDocNumber, senza «n.», «nr», «N°»
 // davanti, così «n. 31/24» si rifiuta come «31/24» (tests/doc-year.test.ts, «con «n.», «nr», «N°» davanti»).
 const y=Number(day.slice(0,4));const two=/^\d+\/(\d{2})$/.exec(docNumberBare(raw));
 const twoYear=two?2000+Number(two[1]):0;
 if(two&&twoYear!==y&&twoYear>=y-10&&twoYear<=y+1)fail(`«${String(raw).trim()}»: «${two[1]}» sembra l’anno 20${two[1]}, ma la data del documento è del ${day.slice(0,4)}: controlla numero e data.`);
}
const TS_ONE_DOCUMENT='Un documento è per un solo cliente, un solo indirizzo e un solo rif. ordine del cliente.';
const TS_MISSING_TEXT='Manca il documento di TeamSystem: prima l’amministrazione lo emette e registra numero e data (scheda dell’ordine › Altro › Documento emesso in TeamSystem, oppure «TeamSystem»).';
const tsNotReadyText=(o:Order)=>`L’ordine di ${o.customer} non è pronto: prima «Conferma il carico».`;
function docKindInput(value:unknown):DocKind{
 if(value!=='DDT'&&value!=='FA')fail('Tipo di documento: DDT oppure fattura accompagnatoria.');
 return value as DocKind;
}
/** Documento di base: DDT con «consegniamo noi»; per chi ritira quello delle impostazioni (di base la fattura accompagnatoria). */
function defaultDocKind(state:Pick<State,'carichi'>,order:Pick<Order,'delivery'>):DocKind{return order.delivery==='ritira'?state.carichi?.pickupKind??'FA':'DDT';}
/**
 * Chiave dello stesso documento: cliente (anagrafica o nome scritto), indirizzo (o ritiro) e, con withRef, rif. ordine
 * del cliente. Senza withRef è la chiave della fermata.
 */
function tsDocKey(o:Order,withRef=true):string{
 const who=o.customerId??`nome:${o.customer.toLocaleLowerCase('it').trim()}`;
 const where=o.delivery==='ritira'?'ritira':sameAddress(o.deliveryAddress??o.destination??'');
 return `${who}|${where}${withRef?`|${o.customerRef?.number??''}`:''}`;
}
/** Riferimento del gestionale nel file per TeamSystem: «PC 90B910BE-1», con «+2» se il documento ha altri due ordini. */
function tsRefText(orderIds:string[],n:number):string{return `PC ${shortOrderId(orderIds[0])}-${n}${orderIds.length>1?`+${orderIds.length-1}`:''}`;}
/**
 * Passa gli ordini (stesso documento) a TeamSystem: order.ts nuovo per ognuno, ordini nell'ordine in cui sono nati. Un
 * passaggio di prima non emesso si rifà; gli ordini che erano nello stesso passaggio e restano fuori perdono il loro.
 */
function tsAssign(state:State,orders:Order[],kind:DocKind,sentAt?:string):{ref:string;ids:string[];dropped:Order[]}{
 const pos=new Map(state.orders.map((o,i)=>[o.id,i]));
 const sorted=[...orders].sort((a,b)=>(pos.get(a.id)??0)-(pos.get(b.id)??0));
 const ids=sorted.map(o=>o.id);const wanted=tsRefText(ids,sorted[0].prepared?.n??nextShipmentNumber(sorted[0]));
 // Il riferimento di prima di questi ordini si libera; quello nuovo non deve essere di altri ordini (id con le stesse prime 8 lettere).
 const oldRefs=new Set(sorted.map(o=>o.ts?.ref).filter((r):r is string=>Boolean(r)));
 const dropped=state.orders.filter(o=>o.ts&&oldRefs.has(o.ts.ref)&&!ids.includes(o.id));
 const taken=(r:string)=>state.orders.some(o=>o.ts?.ref===r&&!ids.includes(o.id)&&!dropped.includes(o));
 let ref=wanted;for(let k=2;taken(ref);k++)ref=`${wanted} (${k})`;
 // Gli ordini rimasti fuori dal gruppo di prima perdono il passaggio: il documento di prima non vale più per loro.
 for(const o of dropped)delete o.ts;
 for(const o of sorted){
  const when=sentAt??(o.ts?.ref===ref?o.ts.sentAt:undefined);
  o.ts={n:o.prepared?.n??nextShipmentNumber(o),ref,kind,...(ids.length>1?{orders:ids.filter(x=>x!==o.id)}:{}),...(when?{sentAt:when}:{}),sig:orderTsSig(o)};
 }
 return {ref,ids,dropped};
}
/** Il numero lo usa un documento caldo (registrazione di un'uscita o order.ts con il numero)? */
function docHeld(state:Pick<State,'orders'>,key:string,number:string):boolean{
 return state.orders.some(o=>o.documents.some(d=>d.doc?.number===number&&docSeriesKey(d.doc.kind,d.doc.date)===key)||(o.ts?.number===number&&Boolean(o.ts.date)&&docSeriesKey(o.ts.kind,o.ts.date!)===key));
}
const ANNULLED_HOW={pronto:'Pronto annullato dopo l’emissione',passaggio:'Passaggio a TeamSystem annullato dopo l’emissione',tutto:'Ordine annullato dopo l’emissione'} as const;
/** Caso del testo di una voce «annullato»: annulla, vale ancora, pronto annullato (fermo), numero riusato da un altro cliente, controlla (F2: non era nostro). */
export type AnnulledCase='annulla'|'vale'|'fermo'|'riusato'|'controlla';
/**
 * Testo di una voce «annullato» calcolato dallo stato di adesso (collaudo 8, giro 3, principio del capo-squadra): una sola
 * funzione, pura, richiamata dopo ogni azione (refreshAnnulled in applyAction). Chi tiene il numero oggi:
 * - un'uscita o un passaggio valido dello stesso documento (anche di un ordine della voce tornato su quel numero): «vale
 *   ancora per …: non annullarlo», con la merce degli ordini tolti da togliere dal documento;
 * - solo il passaggio di un ordine della voce con il pronto annullato: «è in TeamSystem per merce non partita»;
 * - un altro cliente (numero riusato): «controlla che sia intestato a …»; lo stesso cliente su un altro indirizzo (un altro
 *   documento): «riusato per la consegna a … dello stesso cliente», con gli indirizzi (collaudo 9, giro 1);
 * - nessuno: «annulla in TeamSystem …»; con `notOurs` (F2) «non era dell’ordine …: controlla di chi è prima di annullarlo».
 * Chi tiene il numero con un'altra data: «con la data …» (collaudo 9, giro 1).
 * Il testo nomina sempre il cliente e gli ordini della voce. undefined per una voce senza il fatto (scritta prima) o con un
 * ordine che aveva un'uscita su quel numero e non è più nello stato (archiviato): lì il testo resta com'era.
 */
export function annulledText(state:Pick<State,'orders'>,fix:TsFix):{text:string;body:string;case:AnnulledCase;held:string[]}|undefined{
 const a=fix.ann;if(!a)return undefined;
 const series=docSeriesKey(a.kind,a.date);
 const on=(k:DocKind,num?:string,date?:string)=>num===a.number&&Boolean(date)&&docSeriesKey(k,date!)===series;
 if(a.held?.some(id=>!state.orders.some(o=>o.id===id)))return undefined;
 const exits:Order[]=[];const passes:Order[]=[];const dates=new Map<Order,string>();
 for(const o of state.orders){
  const d=o.documents.find(x=>x.doc&&on(x.doc.kind,x.doc.number,x.doc.date));
  if(d){exits.push(o);dates.set(o,d.doc!.date);}
  else if(activeOrder(o)&&o.ts&&on(o.ts.kind,o.ts.number,o.ts.date)){passes.push(o);dates.set(o,o.ts.date!);}
 }
 // Collaudo 9, giro 1: chi tiene il numero con un'altra data lo dice.
 const dated=(o:Order)=>dates.get(o)!==a.date?`con la data ${dmy(dates.get(o)!)}`:'';
 const inVoce=(o:Order)=>a.orders.includes(o.id);
 const same=(o:Order)=>inVoce(o)||tsDocKey(o,false)===a.doc;
 const valid=[...exits,...passes.filter(o=>!inVoce(o)||o.status==='prepared')].filter(same);
 const waiting=passes.filter(o=>inVoce(o)&&o.status!=='prepared').map(o=>o.id);
 const holding=new Set([...exits,...passes].map(o=>o.id));
 const gone=a.orders.filter(id=>!holding.has(id));
 const foreign=[...exits,...passes].filter(o=>!same(o));
 const w=docWords(a.kind);const name=tsDocName(a);const it=a.kind==='DDT'?'lo':'la';const who=fix.customer??'';
 const ords=(ids:string[])=>`${ids.length===1?'ordine':'ordini'} ${ids.map(shortOrderId).join(', ')}`;
 const of=(ids:string[])=>`${ids.length===1?'dell’ordine':'degli ordini'} ${ids.map(shortOrderId).join(', ')}`;
 let body:string;let kase:AnnulledCase;
 if(valid.length){
  kase='vale';
  body=`${w.il} ${name} vale ancora per ${valid.map(o=>`l’ordine ${shortOrderId(o.id)} di ${o.customer} (${[exits.includes(o)?'già partito':'non ancora partito',dated(o)].filter(Boolean).join(', ')})`).join(', ')}: non annullar${it} in TeamSystem.`;
  if(gone.length)body+=` In TeamSystem togli da quel documento la merce ${of(gone)} di ${who}.`;
  if(waiting.length)body+=` Se la merce ${of(waiting)} di ${who} non parte più, toglila da quel documento.`;
  body+=gone.length||waiting.length?' Poi chiudi questa voce.':` Controlla che corrisponda alla merce ${valid.some(o=>exits.includes(o))?'partita':'da far partire'}, poi chiudi questa voce.`;
 }else if(waiting.length){
  kase='fermo';
  body=`${w.il} ${name} è in TeamSystem per merce non partita. Se la merce ${of(waiting)} di ${who} non parte, annull${w.lo} lì; se rifate il pronto uguale, ${gone.length?`togli da quel documento la merce ${of(gone)}, `:''}conferma il numero e chiudi questa voce.`;
 }else if(foreign.length){
  kase='riusato';const ddt=a.kind==='DDT';const riusato=ddt?'stato riusato':'stata riusata';
  // Collaudo 9, giro 1: lo stesso cliente su un altro indirizzo è un altro documento; il nome da solo non li distingue.
  const place=(o:Order)=>o.delivery==='ritira'?'il ritiro del cliente':`la consegna a «${o.deliveryAddress??o.destination}»`;
  const date=(o:Order)=>{const d=dated(o);return d?` ${d}`:'';};
  const own=foreign.filter(o=>o.customer===who);
  if(own.length){
   const mine=state.orders.find(inVoce);const there=[...new Set(own.map(place))].join(' e ');
   body=`${w.il} ${name} era di ${who}${mine?` per ${place(mine)}`:''} (${ords(a.orders)}) ed è ${riusato} per ${own.map(o=>`${place(o)} dello stesso cliente (ordine ${shortOrderId(o.id)})${date(o)}`).join(' e ')}: in TeamSystem controlla che ${w.il} ${w.name} ${a.number} abbia ${there} e non contenga la merce ${of(a.orders)}.`;
  }else{
   const ys=[...new Set(foreign.map(o=>o.customer))].join(' e ');
   const yd=[...new Set(foreign.map(o=>`${o.customer}${date(o)}`))].join(' e ');
   body=`${w.il} ${name} era di ${who} (${ords(a.orders)}) ed è ${riusato} per ${yd}: in TeamSystem controlla che ${w.il} ${w.name} ${a.number} sia ${ddt?'intestato':'intestata'} a ${ys} e non contenga merce di ${who}.`;
  }
 }else if(a.notOurs){kase='controlla';body=`${w.il} ${name} non era ${of(a.orders)} di ${who} (lo ha detto l’amministrazione correggendo il numero): in TeamSystem controlla di chi è prima di annullar${it}.`;}
 else{kase='annulla';body=`annulla in TeamSystem ${w.il} ${name} di ${who} (${ords(a.orders)}).`;}
 return {text:`${ANNULLED_HOW[a.how]}: ${body}`,body,case:kase,held:exits.map(o=>o.id)};
}
/** Testo di una voce «annullato» scritta da main (da4c386, senza il fatto): «… dopo l’emissione: annulla il DDT 10 del 11/12/2026 in TeamSystem.». */
const MAIN_ANNULLED=/^(Ordine annullato|Passaggio a TeamSystem annullato) dopo l’emissione: annulla (il DDT|la fattura accompagnatoria) ([0-9]{1,9}(?:\/[A-Z0-9]{1,6})?) del (\d{2})\/(\d{2})\/(\d{4}) in TeamSystem\.$/;
/**
 * Fatto di una voce «annullato» scritta da main senza il fatto (collaudo 9, giro 1): documento, numero e data dal testo,
 * cliente e indirizzo dall'ordine della voce (che deve essere nello stato), ordini = quello della voce. Altrimenti undefined.
 */
function mainAnnulledFact(state:Pick<State,'orders'>,f:TsFix):TsAnnulled|undefined{
 if(f.kind!=='annullato'||f.ann||!f.orderId)return undefined;
 const m=MAIN_ANNULLED.exec(f.text);const o=m&&state.orders.find(x=>x.id===f.orderId);if(!m||!o)return undefined;
 return {kind:m[2]==='il DDT'?'DDT':'FA',number:m[3],date:`${m[6]}-${m[5]}-${m[4]}`,doc:tsDocKey(o,false),orders:[o.id],how:m[1]==='Ordine annullato'?'tutto':'passaggio'};
}
/**
 * Ricalcola il testo di ogni voce «annullato» con il fatto (dopo ogni azione, collaudo 8, giro 3). Una voce scritta da main
 * (senza il fatto) resta com'era finché nessuno tiene il suo numero; quando un'uscita o un passaggio lo prende, la voce
 * riceve il fatto e da lì il testo lo calcola annulledText (collaudo 9, giro 1: non chiede più di annullare un numero usato).
 */
function refreshAnnulled(state:State):void{
 for(const f of state.tsFixes??[]){
  if(!f.ann){
   const ann=mainAnnulledFact(state,f);const v=ann&&annulledText(state,{...f,ann});
   if(!ann||!v||v.case==='annulla')continue;
   f.ann=ann;
  }
  // F2: il numero dichiarato non nostro è tornato a un ordine della voce (registrato di nuovo, «usalo qui»): casi normali.
  if(f.ann?.notOurs&&annulledHeldByVoice(state,f.ann))delete f.ann.notOurs;
  const v=annulledText(state,f);if(!v||!f.ann)continue;
  f.text=v.text;if(v.held.length)f.ann.held=v.held;else delete f.ann.held;
 }
}
/** Un ordine della voce tiene il numero (un'uscita o il passaggio di un ordine attivo), come lo conta annulledText. */
function annulledHeldByVoice(state:Pick<State,'orders'>,a:TsAnnulled):boolean{
 const series=docSeriesKey(a.kind,a.date);const on=(k:DocKind,num?:string,day?:string)=>num===a.number&&Boolean(day)&&docSeriesKey(k,day!)===series;
 return state.orders.some(o=>a.orders.includes(o.id)&&(o.documents.some(d=>d.doc&&on(d.doc.kind,d.doc.number,d.doc.date))||(activeOrder(o)&&Boolean(o.ts)&&on(o.ts!.kind,o.ts!.number,o.ts!.date))));
}
/**
 * F2 (revisione del reparto sulla testa a43d4ec): l'amministrazione ha detto, con la casella, che il numero `prev` non è degli
 * ordini `ids`. Le voci «annullato» con il fatto su proprio quel numero (tipo, anno) e con uno di quegli ordini ricevono il
 * segno notOurs; le voci di altri ordini, anche dello stesso cliente, no.
 */
function markNotOurs(state:State,ids:string[],prev:{kind:DocKind;number:string;date:string}):void{
 const series=docSeriesKey(prev.kind,prev.date);
 for(const f of state.tsFixes??[])if(f.kind==='annullato'&&f.ann&&f.ann.number===prev.number&&docSeriesKey(f.ann.kind,f.ann.date)===series&&f.ann.orders.some(x=>ids.includes(x)))f.ann.notOurs=true;
}
/**
 * Numero tolto da un documento con una correzione (order.docFix o ts.issue senza «non è di questo ordine») e rimasto solo
 * fra i numeri usati (revisione del reparto, 14/12/2026, S1): restituisce dove era («era sull’uscita 1 di …»), altrimenti
 * undefined. Un numero nell'indice senza docWhere è di un ordine archiviato (un documento vero): nessuna conferma.
 * La usa la pagina per offrire «Sì, … usalo qui».
 */
export function docUsedOnlyInIndex(state:Pick<State,'orders'|'docIndex'|'docWhere'>,kind:DocKind,day:string,number:string):string|undefined{
 const num=normalizeDocNumber(number);if(!num||!day)return undefined;
 const key=docSeriesKey(kind,day);
 if(!state.docIndex?.[key]?.includes(num)||docHeld(state,key,num))return undefined;
 return state.docWhere?.[`${key}|${num}`];
}
/**
 * Documento unico (collaudo 8): le uscite di altri ordini dello stesso cliente e indirizzo (anche con un rif. ordine del
 * cliente diverso, scritto dopo: giro 2) con lo stesso tipo, anno e numero dell'uscita n,
 * e i passaggi non ancora partiti con quel numero, sono lo stesso documento (i doppioni sono bloccati). «Correggi documento»
 * li corregge insieme; la pagina li elenca.
 */
export function sameDocumentExits(state:Pick<State,'orders'>,order:Order,n:number):{exits:{o:Order;d:OrderDocument}[];pending:Order[]}{
 const doc=exitDocuments(order,n).find(d=>d.doc)?.doc;
 if(!doc?.number)return {exits:[],pending:[]};
 const key=docSeriesKey(doc.kind,doc.date);
 const same=(k:DocKind,num?:string,date?:string)=>Boolean(num===doc.number&&date&&docSeriesKey(k,date)===key);
 // Giro 2: cliente e indirizzo, senza il rif. ordine del cliente, che si può scrivere anche dopo la partenza su un ordine solo.
 const others=state.orders.filter(o=>o.id!==order.id&&tsDocKey(o,false)===tsDocKey(order,false));
 return {exits:others.flatMap(o=>o.documents.filter(d=>d.doc&&same(d.doc.kind,d.doc.number,d.doc.date)).map(d=>({o,d}))),pending:others.filter(o=>activeOrder(o)&&o.ts&&same(o.ts.kind,o.ts.number,o.ts.date))};
}
/** «Sì, il DDT 128 è di questo ordine: usalo qui» (S1): la conferma, uguale nel messaggio del server e sul pulsante. */
export function docReuseText(kind:DocKind,number:string):string{const w=docWords(kind);return `Sì, ${w.il} ${w.name} ${number} è di questo ordine: us${w.lo} qui`;}
/** «il 14/12/2026», «l’11/12/2026»: l'articolo davanti alla data. */
const onDay=(day:string)=>`${['01','08','11'].includes(day.slice(8,10))?'l’':'il '}${dmy(day)}`;
/** Dove resta un numero sostituito senza «non è di questo ordine» (S1): per il messaggio di rifiuto. Le più vecchie escono. */
function setDocWhere(state:State,kind:DocKind,day:string,number:string,text:string):void{
 const where={...(state.docWhere??{})};const k=`${docSeriesKey(kind,day)}|${number}`;delete where[k];where[k]=text;
 const keys=Object.keys(where);for(const old of keys.slice(0,Math.max(0,keys.length-DOC_WHERE_MAX)))delete where[old];
 state.docWhere=where;
}
function dropDocWhere(state:State,key:string,number:string):void{
 if(!state.docWhere?.[`${key}|${number}`])return;
 const where={...state.docWhere};delete where[`${key}|${number}`];
 if(Object.keys(where).length)state.docWhere=where;else delete state.docWhere;
}
/**
 * Doppioni (serie + anno + numero): ordini caldi (documenti e order.ts con un altro riferimento) e indice docIndex,
 * mai l'archivio. skipDocs/skipRef: registrazioni dello stesso documento, che non sono doppioni. exitHint: aggiunto al rifiuto
 * quando il numero è su un'uscita partita (Correggi documento, numeri scambiati: collaudo 8).
 * Numero solo nell'indice (nessun documento caldo lo usa, S1 del 14/12): se una correzione l'ha tolto (docWhere) il rifiuto
 * dice dove era e, con reuse (la conferma «Sì, … è di questo ordine: usalo qui», ts.issue e order.docFix), passa: la funzione
 * restituisce dove era, per lo storico. Senza docWhere è di un ordine archiviato o di una sostituzione di prima: rifiutato
 * sempre, come prima (la protezione resta per i numeri usati davvero da un documento).
 */
function checkDocNumber(state:State,kind:DocKind,day:string,number:string,opts:{skipDocs?:Set<OrderDocument>;skipRef?:string;exitHint?:string;skipIndex?:boolean;reuse?:boolean;offerReuse?:boolean}):string|undefined{
 const key=docSeriesKey(kind,day);const w=docWords(kind);const label=`${w.Il} ${w.name} ${number} del ${day.slice(0,4)}`;
 const hot=(o:Order,when:string,hint='Controlla il numero su TeamSystem.')=>fail(`${label} è già ${w.registrato}: ${o.customer}, ordine ${shortOrderId(o.id)}, ${dmy(when)}. ${hint}`);
 let ours=false;
 for(const o of state.orders){
  for(const d of o.documents){
   if(d.doc?.number!==number||docSeriesKey(d.doc.kind,d.doc.date)!==key)continue;
   if(opts.skipDocs?.has(d)){ours=true;continue;}
   hot(o,d.doc.date,opts.exitHint);
  }
  if(o.ts?.number===number&&o.ts.date&&docSeriesKey(o.ts.kind,o.ts.date)===key&&o.ts.ref!==opts.skipRef)hot(o,o.ts.date);
 }
 if(opts.skipIndex||ours||!state.docIndex?.[key]?.includes(number))return undefined;
 const where=state.docWhere?.[`${key}|${number}`];
 // Collaudo 8: anche il numero di un ordine annullato dopo l'emissione resta qui senza traccia (il documento è in TeamSystem).
 if(!where)fail(`${label} è già ${w.registrato}: non è su nessun ordine aperto o chiuso da poco, quindi è di un ordine annullato, di un ordine archiviato o di un documento sostituito prima. Controlla il numero su TeamSystem.`);
 if(opts.reuse)return where;
 fail(`${label} è fra i numeri già usati: ${where}. Nessun documento del gestionale lo usa adesso.${opts.offerReuse?` Se è davvero di questo ordine, conferma «${docReuseText(kind,number)}».`:' Controlla il numero su TeamSystem.'}`);
}
/** Numero nell'indice dei doppioni (aggiunta idempotente); le chiavi più vecchie dell'anno scorso si tolgono. */
function addDocIndex(state:State,kind:DocKind,day:string,number:string,today:string):void{
 const index=state.docIndex??={};const key=docSeriesKey(kind,day);const list=index[key]??=[];
 if(!list.includes(number))list.push(number);
 const oldest=Number(today.slice(0,4))-1;
 for(const k of Object.keys(index))if(Number(k.split('|')[1])<oldest)delete index[k];
 if(state.docWhere){const where={...state.docWhere};for(const k of Object.keys(where))if(Number(k.split('|')[1])<oldest)delete where[k];if(Object.keys(where).length)state.docWhere=where;else delete state.docWhere;}
}
/** Toglie un numero dall'indice se nessun documento caldo e nessun order.ts lo usa più (correzione di un errore di battitura). */
function dropDocIndex(state:State,kind:DocKind,day:string,number:string):void{
 const key=docSeriesKey(kind,day);
 if(docHeld(state,key,number))return;
 dropDocWhere(state,key,number);
 const list=state.docIndex?.[key];if(!list)return;
 const next=list.filter(x=>x!==number);if(next.length)state.docIndex![key]=next;else delete state.docIndex![key];
}
/** Registrazioni (documenti con quantità) dell'uscita n: la prima e le sue correzioni. */
/** «il DDT 140», «la fattura 45»: il documento nominato nei messaggi dei resi (giro 3). */
function docName(doc:{kind:DocKind;number:string}):string{return doc.kind==='DDT'?`il DDT ${doc.number}`:`la fattura ${doc.number}`;}
/** Uscita partita con un documento (giro 4): ordine, numero dell'uscita, prima registrazione, anno e cartoni per lotto. */
type SentExit={order:Order;n:number;first:OrderDocument;year:string;date:string;sums:Map<string,number>};
/**
 * Uscite partite con il documento nominato (giro 3 e 4): stesso tipo e numero e, se scritto, stesso anno (senza anno, tutti
 * gli anni: decide chi chiama). Le uscite di prima senza doc si leggono dal riferimento. Solo ordini caldi.
 */
function sentExits(state:State,want:{kind:DocKind;number:string;year?:string}):SentExit[]{
 const out:SentExit[]=[];
 for(const o of state.orders){
  const docs=o.documents.filter(d=>d.quantities?.length);if(!docs.length)continue;
  const shipments=orderShipments(o);const byN=new Map<number,SentExit>();
  docs.forEach((d,i)=>{
   const ref=d.doc?.number?undefined:refDoc(d.reference);
   const info=d.doc?.number?{kind:d.doc.kind,number:normalizeDocNumber(d.doc.number)??d.doc.number,year:d.doc.date.slice(0,4),date:d.doc.date}:ref?{kind:ref.kind,number:ref.number,year:ref.year??d.at.slice(0,4),date:todayRome(d.at)}:undefined;
   if(!info||info.kind!==want.kind||info.number!==want.number||(want.year&&info.year!==want.year))return;
   const n=shipments[i].n;let ex=byN.get(n);
   if(!ex){ex={order:o,n,first:exitDocuments(o,n)[0]??d,year:info.year,date:info.date,sums:new Map()};byN.set(n,ex);out.push(ex);}
   for(const q of d.quantities)ex.sums.set(q.lotId,(ex.sums.get(q.lotId)??0)+q.quantity);
  });
 }
 return out;
}
/** Cartoni del lotto partito già rientrati con l'uscita (giro 4). */
function returnedOf(first:OrderDocument,lotId:string):number{return first.returned?.find(r=>r.lotId===lotId)?.quantity??0;}
function setReturned(first:OrderDocument,lotId:string,quantity:number):void{const list=first.returned??=[];const row=list.find(r=>r.lotId===lotId);if(row)row.quantity=quantity;else list.push({lotId,quantity});}
function exitDocuments(order:Order,n:unknown):OrderDocument[]{
 if(typeof n!=='number'||!Number.isSafeInteger(n))return [];
 const docs=order.documents.filter(d=>d.quantities?.length);const shipments=orderShipments(order);
 return docs.filter((_,i)=>shipments[i].n===n);
}
/** Saldo EPAL del cliente; uno nuovo solo sotto EPAL_BALANCES_MAX (azioni EPAL: oltre si rifiuta con il messaggio). */
function epalEntry(state:State,customerId:string,today:string):EpalBalance{
 const epal=state.epal??{};const entry=epal[customerId];if(entry)return entry;
 if(Object.keys(epal).length>=EPAL_BALANCES_MAX)fail(`Ci sono già ${EPAL_BALANCES_MAX} saldi EPAL: è il massimo. Avvisa chi segue il gestionale.`);
 state.epal=epal;return epal[customerId]={balance:0,firstAt:today,lastAt:today};
}
/** Stessa fermata dello stesso mezzo nello stesso giorno: un solo cliente e un solo indirizzo. */
function checkPlanStops(state:State,day:string):void{
 const seen=new Map<string,{who:string;order:Order}>();
 for(const o of state.orders){
  const p=o.plan;if(!activeOrder(o)||!p||p.day!==day||!p.vehicleId||p.stop===undefined)continue;
  const at=`${p.vehicleId}|${p.stop}`;const who=tsDocKey(o,false);const before=seen.get(at);
  if(before!==undefined&&before.who!==who){
   // Giro 1: si dice chi c'è, anche l'ordine che la schermata non mostra fra le fermate (in attesa di produzione).
   const v=(state.vehicles??[]).find(x=>x.id===p.vehicleId);
   const name=(x:Order)=>`${x.customer}${orderWaitsProduction(x)?' (in attesa di produzione, non si vede fra le fermate)':!openOrderLines(x).length?' (niente da preparare, non si vede fra le fermate)':''}`;
   fail(`Fermata ${p.stop} del ${v?.name??'mezzo'}: ci sono due clienti diversi, ${name(before.order)} e ${name(o)}. Dai a ciascuno la sua fermata.`);
  }
  seen.set(at,{who,order:o});
 }
}
/** «Piano di carico di giovedì 11/12/2026 – Furgone 1 · AB123CD: 1 Market Bianchi, 2 Bar Rossi; da assegnare: Forno Verdi; tolti dal giorno: …». */
function loadPlanText(state:State,day:string,placed:{order:Order;vehicle?:Vehicle;stop?:number}[],removed:Order[]):string{
 const parts:string[]=[];const names=(list:{order:Order}[])=>list.map(x=>x.order.customer).join(', ');
 for(const v of state.vehicles??[]){
  const on=placed.filter(x=>x.vehicle?.id===v.id).sort((a,b)=>(a.stop??100)-(b.stop??100));
  if(on.length)parts.push(`${vehicleSummary(v)}: ${[...new Set(on.map(x=>`${x.stop!==undefined?`${x.stop} `:''}${x.order.customer}`))].join(', ')}`);
 }
 const free=placed.filter(x=>!x.vehicle&&x.order.delivery!=='ritira');if(free.length)parts.push(`da assegnare: ${names(free)}`);
 const pickups=placed.filter(x=>x.order.delivery==='ritira');if(pickups.length)parts.push(`ritira il cliente: ${names(pickups)}`);
 if(removed.length)parts.push(`tolti dal giorno: ${removed.map(o=>o.customer).join(', ')}`);
 // Giro 1 (punto 8): un mezzo con l'ATP scaduto (o senza scadenza) quel giorno si accetta nel piano, ma il dettaglio lo dice.
 const off=[...new Set(placed.filter(x=>x.vehicle&&(atpStatus(x.vehicle,day)==='expired'||atpStatus(x.vehicle,day)==='missing')).map(x=>x.vehicle!.name))];
 // Giro 2 (punto 17): niente punto doppio dopo un nome che finisce con il punto («S.r.l.»).
 const body=parts.join('; ');
 return `Piano di carico di ${dayName(day)} – ${body}${body.endsWith('.')?'':'.'}${off.length?` ATP scaduto: questo mezzo non parte (${off.join(', ')}).`:''}`;
}
type DispatchDoc={reference:string;doc?:DocInfo;ts?:OrderTs;sharedWith?:string};
/**
 * Documento della partenza (regole V2 dell'11/12/2026).
 * - Correzione (correctionOf): riferimento e documento dell'uscita corretta; mai un documento scritto.
 * - Solo documentRef (pagine e prove di prima): il riferimento libero, come prima, ma solo se l'ordine non è passato a
 *   TeamSystem (nessun order.ts). Passato senza numero: rifiutato ('ts-missing'), va scritto il numero o annullato il
 *   passaggio. Con il documento emesso valgono le regole qui sotto e il riferimento scritto si ignora.
 * - Uscita nuova: il documento emesso in TeamSystem per quest'uscita ('ts-missing' se manca), con il pronto di allora
 *   ('ts-changed' se è cambiato). La partenza non ricontrolla il proprio numero (l'ha controllato ts.issue). Gli ordini con
 *   lo stesso riferimento PC sono lo stesso documento: chi parte dopo il primo lo ha «condiviso».
 */
function dispatchDocument(state:State,order:Order,action:Extract<Action,{type:'order.dispatch'}>,n0:number,legacy=false):DispatchDoc{
 const wrote=action.doc!==undefined&&action.doc!==null;
 if(action.correctionOf!==undefined&&action.correctionOf!==null){
  if(wrote)fail('Correzione: non scrivere un altro documento.');
  const exit=exitDocuments(order,action.correctionOf);if(!exit.length)fail(`Uscita ${String(action.correctionOf)} non trovata in questo ordine.`);
  const doc=exit.find(d=>d.doc)?.doc;
  return {reference:exit[0].reference,...(doc?{doc:{...doc}}:{})};
 }
 if(!wrote&&action.documentRef!==undefined){
  // Giro 2 (punto 8, P20): un ordine nuovo (con consegna o ritiro) non parte con il solo riferimento libero.
  if(!order.ts&&!legacy&&order.delivery!==undefined)fail('Manca il documento di TeamSystem: prima l’amministrazione deve emettere il documento in TeamSystem e registrare numero e data. Il riferimento libero vale solo per gli ordini di prima.','ts-missing');
  if(!order.ts)return {reference:text(action.documentRef,'Riferimento documento di uscita',120)};
  // Passato a TeamSystem ma ancora senza numero: il riferimento libero non scavalca il passaggio (revisione dell'11/12/2026).
  if(!order.ts.number)fail(`L’ordine è già passato a TeamSystem (rif. ${order.ts.ref}) ma il numero del documento non è registrato: scrivi il numero del documento emesso (scheda dell’ordine › Altro › Documento emesso in TeamSystem, oppure «TeamSystem») oppure annulla il passaggio a TeamSystem.`,'ts-missing');
 }
 const ts=order.ts?.number&&order.ts.date&&order.ts.n===n0?order.ts:fail(TS_MISSING_TEXT,'ts-missing');
 const number=ts.number!;const w=docWords(ts.kind);const doc:DocInfo={kind:ts.kind,number,date:ts.date!};
 if(orderTsSig(order)!==ts.sig)fail(`Il pronto è cambiato dopo l’emissione ${w.del} ${tsDocName(ts)}: l’amministrazione deve correggere il documento in TeamSystem e confermarlo di nuovo.`,'ts-changed');
 if(wrote){
  const a=action.doc as {kind?:unknown;number?:unknown;date?:unknown};
  if(a.kind!==doc.kind||normalizeDocNumber(a.number)!==number||a.date!==doc.date)fail(`Il documento emesso per quest’uscita è ${w.il} ${tsDocName(ts)}: ricarica la pagina.`);
 }
 const key=docSeriesKey(doc.kind,doc.date);
 const sharedWith=(ts.orders??[]).find(id=>state.orders.some(o=>o.id===id&&o.documents.some(d=>d.doc!==undefined&&d.doc.number===number&&docSeriesKey(d.doc.kind,d.doc.date)===key)));
 return {reference:docReference({kind:doc.kind,number,date:doc.date}),doc:sharedWith?{...doc,shared:true}:doc,ts,...(sharedWith?{sharedWith}:{})};
}
/**
 * Scarico al numero del documento (F6; flusso di Teo, passi 7-8): il motivo per cui ts.issue non scarica l'ordine,
 * oppure undefined (si scarica). Pura: gli stessi controlli della partenza (dispatchDocument, righe del pronto,
 * dispatchLoad) fatti prima di cambiare qualcosa, così ts.issue non fallisce mai per lo scarico. Il mezzo viene solo
 * dall'ultima versione delle pedane confermate, mai dal piano o da un'uscita passata. La usano ts.issue e gli avvisi
 * «numero registrato ma non scaricato» (F8a). today = oggi a Roma.
 */
export function unloadBlock(state:State,o:Order,today:string=todayRome()):string|undefined{
 if(!autoUnloadOn(state))return 'Scarico automatico spento in Configurazione: registra la partenza a mano.';
 const p=o.prepared;
 if(o.status!=='prepared'||!p)return 'L’ordine non è pronto.';
 if(!p.confirm)return 'Pronto senza la conferma del carico (ordine di prima): registra la partenza a mano.';
 if(o.unclear)return `Da chiarire: ${o.unclear.note}.`;
 if(openBroken(o).some(b=>b.n===p.n&&b.decide))return 'Cartone rotto da decidere: prima l’amministrazione risponde se il cliente lo vuole dopo e registra lo scarto.';
 const ts=o.ts;
 if(!ts?.number||!ts.date||ts.n!==nextShipmentNumber(o))return 'Manca il numero del documento di TeamSystem.';
 if(orderTsSig(o)!==ts.sig)return 'Il carico è cambiato dopo il passaggio a TeamSystem: controlla il documento in TeamSystem e registra di nuovo lo stesso numero per confermarlo.';
 const ready=p.lines.filter(l=>l.quantity>0);
 if(!ready.length)return 'Nessun cartone nel pronto.';
 for(const l of ready){
  const line=o.lines.find(r=>r.lotId===l.lotId);const lot=state.lots.find(x=>x.id===l.lotId);
  if(!line||!lot||l.quantity>line.quantity-line.shipped)return 'Il pronto non torna con le righe dell’ordine: annulla il pronto e rifallo.';
  if(lot.expiry&&lot.expiry<today)return `Il lotto ${lot.code} è scaduto: non parte.`;
  if(lot.quantity-lot.blocked<l.quantity)return `Giacenza insufficiente nel lotto ${lot.code}: controlla la cella, poi registra la partenza a mano.`;
 }
 // Ogni ordine porta le sue pedane confermate, anche sul documento condiviso (difetto 5 della revisione #78): con le pedane
 // serve il loro mezzo; senza pedane il mezzo serve solo al primo ordine del documento (come la partenza a mano).
 const key=docSeriesKey(ts.kind,ts.date);
 const shared=(ts.orders??[]).some(id=>state.orders.some(x=>x.id===id&&x.documents.some(d=>d.doc!==undefined&&d.doc.number===ts.number&&docSeriesKey(d.doc.kind,d.doc.date)===key)));
 const last=p.loads?.at(-1);
 if(o.delivery!=='ritira'&&(last||(!shared&&o.delivery==='noi'))){
  if(!last?.vehicleId)return 'Manca il mezzo nelle pedane confermate: registra la partenza scegliendo il mezzo.';
  const v=(state.vehicles??[]).find(m=>m.id===last.vehicleId);
  if(!v||!v.active)return `Il mezzo ${v?.name??'delle pedane'} è disattivato: registra la partenza con un altro mezzo.`;
  const atp=atpStatus(v,today);
  if(atp==='expired')return `ATP del ${v.name} scaduto il ${dmy(atpExpiryDay(v.atpExpiry!))}: registra la partenza con un altro mezzo.`;
  if(atp==='missing')return `Manca la scadenza dell’ATP del ${v.name}: scrivila in Configurazione, poi registra la partenza.`;
 }
 return undefined;
}
/** Carico della partenza al numero (F6): dall'ultima versione delle pedane confermate; EPAL non scritte = 0. */
function unloadLoad(o:Order):DispatchLoadInput|undefined{
 const last=o.prepared?.loads?.at(-1);if(!last)return undefined;
 return {pallets:last.pallets.length,epalOut:last.epalOut??0,epalIn:0,...(last.vehicleId?{vehicleId:last.vehicleId}:{}),...(last.driver?{driver:last.driver}:{})};
}
/**
 * Partenza a mano con pedane o mezzo diversi da quelli confermati al carico (collaudo A+B, difetto 1): non si rifiuta (il
 * foglio vince), ma lo storico e la finestra lo dicono con lo stesso testo. Vuoto = uguali o niente di confermato.
 */
export function confirmedLoadWarning(state:Pick<State,'vehicles'>,confirmed:{pallets:number;vehicleId?:string}|undefined,pallets:number|null|undefined,vehicleId:string|undefined):string{
 if(!confirmed)return '';
 const parts:string[]=[];const it=(v:number)=>new Intl.NumberFormat('it-IT').format(v);
 if(pallets!==null&&pallets!==undefined&&pallets!==confirmed.pallets)parts.push(`partono ${it(pallets)} ${pallets===1?'pedana':'pedane'}, al carico ne sono state confermate ${it(confirmed.pallets)}`);
 if(confirmed.vehicleId&&vehicleId&&vehicleId!==confirmed.vehicleId){const name=(id:string)=>(state.vehicles??[]).find(v=>v.id===id)?.name??'un altro mezzo';parts.push(`parte il ${name(vehicleId)}, al carico era confermato il ${name(confirmed.vehicleId)}`);}
 return parts.length?`Attenzione: ${parts.join('; ')}. Se il foglio dice così, correggi le pedane (Altro › Correggi le pedane).`:'';
}
/**
 * Carico della partenza (pedane, EPAL, mezzo, autista), solo sulla prima registrazione del documento. Le chiavi della
 * temperatura si ignorano (Teo, 11/12/2026: «la temperatura da inserire la puoi togliere»). ATP scaduto con «consegniamo
 * noi»: rifiutata. Giorno e fermata dal piano di carico.
 */
function dispatchLoad(state:State,order:Order,input:unknown,docRes:DispatchDoc,correctionN:number|undefined,today:string,ownLoad=false):DispatchLoad{
 if(correctionN!==undefined)fail(`Correzione dell’uscita ${correctionN}: pedane, EPAL e mezzo restano quelli della prima registrazione. Per le EPAL usa «Rettifica EPAL».`);
 // ownLoad (scarico al numero): le pedane confermate sono solo di quest'ordine, anche sul documento condiviso.
 if(docRes.sharedWith&&!ownLoad)fail(`Lo stesso documento è già registrato con l’ordine ${shortOrderId(docRes.sharedWith)}: pedane, EPAL e mezzo sono già lì.`);
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Dati del carico non validi.');
 const x=input as Record<string,unknown>;
 const whole=(v:unknown,max:number,message:string)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=max?v:fail(message);
 const has=(v:unknown)=>v!==undefined&&v!==null&&v!=='';
 const load:DispatchLoad={pallets:whole(x.pallets,99,'Pedane: un numero intero da 0 a 99.'),epalOut:whole(x.epalOut,999,'EPAL consegnate: un numero intero da 0 a 999.'),epalIn:has(x.epalIn)?whole(x.epalIn,999,'EPAL rese: un numero intero da 0 a 999.'):0};
 if(order.delivery==='ritira'){
  if(has(x.vehicleId))fail('Ritira il cliente: non scegliere un nostro mezzo. Scrivi la targa del suo, se vuoi.');
  if(has(x.plate))load.plate=normalizePlate(x.plate)??fail('Targa del mezzo del cliente: lettere e cifre senza spazi.');
 }else{
  // Collaudo giro 1 (punto 1): con «consegniamo noi» il mezzo è obbligatorio e l'ATP deve avere la scadenza scritta.
  if(!has(x.vehicleId))fail('Scegli il mezzo che parte.','vehicle-missing');
  const v=(state.vehicles??[]).find(m=>m.id===x.vehicleId&&m.active)??fail('Mezzo non trovato o disattivato.');
  const atp=atpStatus(v,today);
  if(atp==='expired')fail(`ATP del ${v.name} scaduto il ${dmy(atpExpiryDay(v.atpExpiry!))}: con questo mezzo i surgelati non partono. Scegli un altro mezzo.`,'atp-expired');
  if(atp==='missing')fail('Scrivi la scadenza dell’ATP di questo mezzo in Configurazione prima di caricare surgelati.','atp-missing');
  Object.assign(load,{vehicleId:v.id,vehicleName:v.name,plate:v.plate,...(v.atpClass?{atpClass:v.atpClass}:{}),...(v.atpExpiry?{atpExpiry:v.atpExpiry}:{})});
 }
 const driver=optionalText(x.driver,'Autista',60);if(driver)load.driver=driver;
 // Ora vera di partenza (giro 1, punto 6): solo informazione, non scavalca il documento né il blocco.
 if(has(x.time)){const time=typeof x.time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time)?x.time:fail('Ora vera di partenza: scrivi ore e minuti, per esempio 05:35.');load.time=time;}
 // Giorno sempre scritto (giro 1, punto 7): quello del piano, altrimenti oggi; la partenza resta nei Carichi del giorno.
 load.day=order.plan?.day??today;if(order.plan?.stop!==undefined)load.stop=order.plan.stop;
 return load;
}
/**
 * Mezzo proposto per la conferma del carico (F4, R2 della v4 e correzioni v4.1 punto 1): solo con «consegniamo noi»; il mezzo
 * del piano se è attivo, altrimenti l'unico mezzo attivo con l'ATP valido, se ce n'è uno solo (fatto fisso «un solo camion»:
 * un vecchio mezzo lasciato attivo con l'ATP scaduto non toglie la proposta, collaudo A+B prova 9); mai dal carico di
 * un'uscita passata. Un mezzo con l'ATP scaduto o senza scadenza non si propone: torna l'avviso da mostrare (caso 11c).
 * why: 'piano' = dal piano di carico, 'unico' = l'unico utilizzabile. Pura; day = oggi a Roma.
 */
export type VehicleProposal={vehicleId?:string;warning?:string;why?:'piano'|'unico'};
export function vehicleProposal(state:Pick<State,'vehicles'>,order:Pick<Order,'delivery'|'plan'>,day:string=todayRome()):VehicleProposal{
 if(order.delivery!=='noi')return {};
 const active=(state.vehicles??[]).filter(v=>v.active);
 const atpWarning=(v:Vehicle):string|undefined=>{const atp=atpStatus(v,day);return atp==='expired'?`ATP del ${v.name} scaduto il ${dmy(atpExpiryDay(v.atpExpiry!))}: nessun mezzo proposto.`:atp==='missing'?`Manca la scadenza dell’ATP del ${v.name}: nessun mezzo proposto.`:undefined;};
 const planned=order.plan?.vehicleId?active.find(v=>v.id===order.plan!.vehicleId):undefined;
 if(planned){const warning=atpWarning(planned);return warning?{warning}:{vehicleId:planned.id,why:'piano'};}
 const usable=active.filter(v=>!atpWarning(v));
 if(usable.length===1)return {vehicleId:usable[0].id,why:'unico'};
 if(usable.length)return {};
 if(active.length===1)return {warning:atpWarning(active[0])!};
 return active.length?{warning:'Nessun mezzo attivo ha l’ATP valido: nessun mezzo proposto.'}:{};
}
/** Id del mezzo proposto (vehicleProposal), oppure undefined. La stessa funzione la usa il server quando load.vehicleId manca. */
export function proposedVehicle(state:Pick<State,'vehicles'>,order:Pick<Order,'delivery'|'plan'>,day:string=todayRome()):string|undefined{return vehicleProposal(state,order,day).vehicleId;}
/**
 * Pedane confermate (F4): controlla l'input e restituisce la versione senza v/at, più gli avvisi e il testo per lo storico.
 * want: cartoni per lotto che devono tornare (righe pronte; dopo la partenza, le quantità dell'uscita). previous: la
 * versione prima (correzione): i campi assenti si prendono da lì. departed: uscita già partita (il mezzo non cambia, nessuna proposta).
 */
/** Avviso dell'ATP alla conferma del carico (il rifiuto è alla partenza, dispatchLoad): stesse parole in lib/load-confirm.ts. */
export function loadAtpWarning(vehicle:Vehicle,day:string):string|undefined{
 const atp=atpStatus(vehicle,day);
 if(atp==='expired')return `ATP del ${vehicle.name} scaduto il ${dmy(atpExpiryDay(vehicle.atpExpiry!))}: alla partenza scegli un altro mezzo.`;
 if(atp==='missing')return `Manca la scadenza dell’ATP del ${vehicle.name}: scrivila in Configurazione prima della partenza.`;
 return undefined;
}
function confirmLoad(state:State,order:Order,input:unknown,ctx:{want:Map<string,number>;departed:boolean;previous?:LoadConfirm;n:number;today:string}):{load:Omit<LoadConfirm,'v'|'at'>;warnings:string[];proposed:boolean}{
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Pedane confermate non valide.');
 const x=input as Record<string,unknown>;const prev=ctx.previous;
 const has=(v:unknown)=>v!==undefined&&v!==null&&v!=='';
 if(!Array.isArray(x.pallets)||x.pallets.length<1||x.pallets.length>99)fail('Pedane: da 1 a 99.');
 const pallets:LoadPallet[]=[];
 (x.pallets as unknown[]).forEach((raw,i)=>{
  const where=`Pedana ${i+1}`;
  if(!raw||typeof raw!=='object'||Array.isArray(raw))fail(`${where}: dati non validi.`);
  const p=raw as Record<string,unknown>;
  if(!LOAD_PALLET_KINDS.includes(p.k as LoadPalletKind))fail(`${where}: tipo non valido (intera, resto o mista).`);
  if(!Array.isArray(p.r)||p.r.length<1)fail(`${where}: scrivi almeno un lotto.`);
  if((p.r as unknown[]).length>50)fail(`${where}: al massimo 50 lotti.`);
  const seen=new Set<string>();const rows:[string,number][]=[];
  for(const row of p.r as unknown[]){
   if(!Array.isArray(row)||row.length!==2||typeof row[0]!=='string')fail(`${where}: riga non valida.`);
   const [lotId,q]=row as [string,unknown];
   if(typeof q!=='number'||!Number.isSafeInteger(q)||q<1||q>99_999)fail(`${where}: cartoni, un numero intero da 1 a 99999.`);
   if(seen.has(lotId))fail(`${where}: lotto ripetuto, scrivilo una volta sola.`);seen.add(lotId);
   if(!ctx.want.has(lotId)&&!state.lots.some(l=>l.id===lotId))fail(`${where}: lotto non trovato.`);
   rows.push([lotId,q as number]);
  }
  pallets.push({k:p.k as LoadPalletKind,r:rows});
 });
 // Somme per lotto: devono tornare esattamente con il carico (prima della partenza) o con l'uscita (dopo).
 const got=new Map<string,number>();for(const p of pallets)for(const [lotId,q] of p.r)got.set(lotId,(got.get(lotId)??0)+q);
 const code=(lotId:string)=>state.lots.find(l=>l.id===lotId)?.code??'(lotto archiviato)';
 const diffs=[...new Set([...ctx.want.keys(),...got.keys()])].filter(id=>(got.get(id)??0)!==(ctx.want.get(id)??0)).map(id=>`${code(id)} ${got.get(id)??0} invece di ${ctx.want.get(id)??0}`);
 if(diffs.length)fail(`Le pedane non tornano con ${ctx.departed?'i lotti partiti':'il carico confermato'}: ${diffs.join('; ')}.`);
 // Intera: solo un avviso se i cartoni non sono quelli della regola dell'articolo (di base 9 × 6 = 54).
 const warnings:string[]=[];
 pallets.forEach((p,i)=>{
  if(p.k!=='intera')return;
  const products=[...new Set(p.r.map(([lotId])=>state.lots.find(l=>l.id===lotId)?.productId))];
  if(products.length>1){warnings.push(`P${i+1} intera con più articoli: controlla il foglio.`);return;}
  const product=state.products.find(y=>y.id===products[0]);if(!product)return;
  // In cartoni anche per gli articoli in confezioni (righe in pezzi): collaudo di chiusura, difetto 2.
  const upb=product.unitsPerBox>1?product.unitsPerBox:1;
  const rule=palletRuleOf(product);const per=rule.perLayer*rule.layers;const total=p.r.reduce((t,[,q])=>t+Math.ceil(q/upb),0);
  if(total!==per)warnings.push(`P${i+1} intera con ${total} cartoni, la pedana di ${product.code} è di ${per}.`);
 });
 const load:Omit<LoadConfirm,'v'|'at'>={pallets};
 // Mezzo (revisione del reparto 17/12, PR #77 punto 4): il mezzo e l'ATP si chiedono SOLO alla partenza, come su main.
 // Qui facoltativo: con «noi» il server mette quello proposto (vehicleProposal) se c'è; ATP scaduto o senza scadenza è
 // un avviso. Con «ritira» mai un nostro mezzo.
 let proposed=false;
 if(order.delivery==='ritira'){
  if(has(x.vehicleId))fail('Ritira il cliente: non scegliere un nostro mezzo.');
 }else{
  let vehicleId:unknown=has(x.vehicleId)?x.vehicleId:x.vehicleId===undefined?prev?.vehicleId:undefined;
  if(vehicleId!==undefined&&typeof vehicleId!=='string')fail('Mezzo non trovato o disattivato.');
  if(vehicleId===undefined&&!ctx.departed&&!prev){const prop=vehicleProposal(state,order,ctx.today);vehicleId=prop.vehicleId;proposed=vehicleId!==undefined;if(prop.warning)warnings.push(prop.warning);}
  if(vehicleId!==undefined&&vehicleId!==prev?.vehicleId){
   if(ctx.departed)fail(`Il mezzo dell’uscita ${ctx.n} è già partito: con le pedane non si cambia.`);
   const v=(state.vehicles??[]).find(m=>m.id===vehicleId&&m.active)??fail('Mezzo non trovato o disattivato.');
   const atpWarning=loadAtpWarning(v,ctx.today);if(atpWarning)warnings.push(atpWarning);
  }
  if(vehicleId!==undefined)load.vehicleId=vehicleId as string;
 }
 const epal:unknown=has(x.epalOut)?x.epalOut:x.epalOut===undefined?prev?.epalOut:undefined;
 if(epal!==undefined){if(typeof epal!=='number'||!Number.isSafeInteger(epal)||epal<0||epal>999)fail('EPAL consegnate: un numero intero da 0 a 999.');load.epalOut=epal as number;}
 const driver=has(x.driver)?optionalText(x.driver,'Autista',60):x.driver===undefined?prev?.driver:undefined;if(driver)load.driver=driver;
 return {load,warnings,proposed};
}
/** Aggiunge una versione delle pedane (F4b): nello stato la v1 e le ultime 4. true = versioni di mezzo solo nello storico. */
function pushLoad(target:OrderPrepared,version:LoadConfirm):boolean{
 const all=[...(target.loads??[]),version];const trimmed=all.length>LOADS_KEPT;
 target.loads=trimmed?[all[0],...all.slice(-(LOADS_KEPT-1))]:all;return trimmed;
}
/** Somme per lotto diverse (F4b): pedane contro carico o uscita. */
function sumsDiffer(got:Map<string,number>,want:Map<string,number>):boolean{
 return [...new Set([...got.keys(),...want.keys()])].some(id=>(got.get(id)??0)!==(want.get(id)??0));
}
/** Voce «Da correggere in TeamSystem» del lotto partito diverso (A1 della v4): «… (DDT 812 del 14/12): L101 → L102 × 10. …». */
function lotFixText(n:number,kind:DocKind,number:string,date:string|undefined,from:string,to:string,quantity:number):string{
 return `Lotto partito diverso nell’uscita ${n} (${docWords(kind).name} ${number}${date?` del ${dmy(date).slice(0,5)}`:''}): ${from} → ${to} × ${quantity}. Correggi il documento in TeamSystem.`;
}
/** Pedane dell'uscita n e cartoni che devono tornare: il pronto in corso (righe pronte) o l'uscita partita (tutti i suoi documenti). */
function loadTarget(order:Order,n:number):{target?:OrderPrepared;want:Map<string,number>}|undefined{
 const want=new Map<string,number>();
 if(order.status==='prepared'&&order.prepared?.n===n){for(const l of order.prepared.lines)if(l.quantity>0)want.set(l.lotId,l.quantity);return {target:order.prepared,want};}
 const docs=exitDocuments(order,n);if(!docs.length)return undefined;
 for(const d of docs)for(const q of d.quantities)want.set(q.lotId,(want.get(q.lotId)??0)+q.quantity);
 return {target:docs[0].prepared,want};
}
/**
 * Pedane dell'uscita n da aggiornare (F4b, R1): l'ultima versione non torna con i lotti dell'uscita (dopo una correzione
 * della partenza, o una proposta automatica incompleta). Senza pedane confermate: false. La usano F8a («Pedane
 * dell'uscita n da aggiornare») e la ricerca F10 («pedane da ricontrollare»: mai un lotto che non è nell'uscita).
 */
export function palletsMismatch(order:Order,n:number):boolean{
 const t=loadTarget(order,n);const last=t?.target?.loads?.at(-1);
 return last?sumsDiffer(palletSums(last.pallets),t!.want):false;
}
/**
 * Ultima versione proposta in automatico (auto:true) con il lotto vecchio che stava su più pedane (F4b, v4): la pedana
 * del lotto nuovo è una supposizione, la ricerca scrive «pedana proposta in automatico».
 */
export function autoPalletMulti(order:Order,n:number):boolean{
 const loads=loadTarget(order,n)?.target?.loads;const last=loads?.at(-1);const prev=loads?.at(-2);
 if(!last?.auto||!prev)return false;
 const before=palletSums(prev.pallets);const after=palletSums(last.pallets);
 return [...before.keys()].filter(id=>(before.get(id)??0)>(after.get(id)??0)).some(id=>prev.pallets.filter(p=>p.r.some(([lotId])=>lotId===id)).length>1);
}
/** Una versione delle pedane, intera, per il dettaglio dello storico (F4): «Pedane v2 (2): P1 intera 00123 lotto 261204 × 54; …». */
function loadText(state:State,l:LoadConfirm,proposed=false):string{
 const lotName=(lotId:string)=>{const lot=state.lots.find(x=>x.id===lotId);const p=lot&&state.products.find(y=>y.id===lot.productId);return lot?`${p?.code??'articolo'} lotto ${lot.code}`:'lotto archiviato';};
 const pallets=l.pallets.map((p,i)=>`P${i+1} ${LOAD_PALLET_KIND_NAMES[p.k]} ${p.r.map(([lotId,q])=>`${lotName(lotId)} × ${q}`).join(', ')}`).join('; ');
 const v=l.vehicleId?(state.vehicles??[]).find(m=>m.id===l.vehicleId):undefined;
 return `Pedane v${l.v} (${l.pallets.length}): ${pallets}.${v?` Mezzo ${vehicleSummary(v)}${proposed?' (proposto)':''}.`:''}${l.epalOut!==undefined?` EPAL consegnate ${l.epalOut}.`:''}${l.driver?` Autista ${l.driver}.`:''}`;
}
/** Effetti della partenza nello stesso evento: indice dei numeri, saldo EPAL, piano e documento in TeamSystem consumati. Frasi del dettaglio. */
function dispatchEffects(state:State,order:Order,docRes:DispatchDoc,load:DispatchLoad|undefined,quantities:{lotId:string;quantity:number}[],today:string):string{
 const out:string[]=[];
 if(docRes.doc?.number)addDocIndex(state,docRes.doc.kind,docRes.doc.date,docRes.doc.number,today);
 if(docRes.ts&&docRes.doc)out.push(`Documento: ${docReference({kind:docRes.doc.kind,number:docRes.doc.number!,date:docRes.doc.date})} (emesso in TeamSystem).`);
 if(docRes.sharedWith)out.push(load?`Stesso documento dell’ordine ${shortOrderId(docRes.sharedWith)}; pedane ed EPAL di quest’ordine qui sotto.`:`Stesso documento dell’ordine ${shortOrderId(docRes.sharedWith)}: pedane, EPAL e mezzo sono registrati lì.`);
 if(load){
  let balance='';let skipped='';
  if(load.epalOut||load.epalIn){
   if(!order.customerId)skipped=' Cliente non in anagrafica: saldo EPAL non aggiornato.';
   else{
    const epal=state.epal??{};let entry=epal[order.customerId];
    if(!entry&&Object.keys(epal).length>=EPAL_BALANCES_MAX)skipped=` Saldo EPAL non aggiornato: ${EPAL_BALANCES_MAX} saldi, il massimo.`;
    else{
     if(!entry){entry={balance:0,firstAt:today,lastAt:today};epal[order.customerId]=entry;state.epal=epal;}
     const before=entry.balance;entry.balance+=load.epalOut-load.epalIn;entry.lastAt=today;
     balance=` (saldo ${order.customer} ${signed(before)} → ${signed(entry.balance)})`;
    }
   }
  }
  out.push(`Pedane ${load.pallets} · EPAL consegnate ${load.epalOut}, rese ${load.epalIn}${balance}.${skipped}`);
  if(load.time)out.push(`Ora vera di partenza ${load.time}.`);
  if(load.vehicleName)out.push(`Mezzo ${load.vehicleName} · ${load.plate} (${vehicleAtpText(load)})${load.driver?`, autista ${load.driver}`:''}.`);
  else if(load.plate)out.push(`Ritira il cliente con il mezzo ${load.plate}${load.driver?`, autista ${load.driver}`:''}.`);
  else if(load.driver)out.push(`Autista ${load.driver}.`);
 }
 const lots=quantities.map(q=>{const lot=state.lots.find(l=>l.id===q.lotId);const p=lot&&state.products.find(x=>x.id===lot.productId);return `${p?.code??'articolo'} L ${lot?.code??'?'} × ${q.quantity}`;});
 if(lots.length)out.push(`Lotti: ${lots.join('; ')}.`);
 if(!docRes.ts&&order.ts?.number)out.push(`Il documento emesso in TeamSystem (${tsDocName(order.ts)}) non è servito per questa partenza: se non serve, annullalo lì.`);
 delete order.plan;delete order.ts;
 return out.length?` ${out.join(' ')}`:'';
}
