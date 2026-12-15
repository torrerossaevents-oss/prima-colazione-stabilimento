/**
 * Synthetic growth benchmark. Builds fictitious workspaces of increasing size and
 * measures JSON size, parse+validate and one applyAction (clone+validate+serialize).
 * Usage: node --experimental-strip-types scripts/bench-workspace.ts
 * Ultima tabella (flusso completo, F13): stato a fine anno con ordini scritti dalle azioni vere (scripts/bench-archive.ts).
 * Columns: kB/parseValidateMs/applyActionMs = everything in one JSON row (before);
 * hotKB/hotApplyMs = hot state after partition (after). Synthetic rhythm, not real data.
 */
import { pathToFileURL } from 'node:url';
import { addDays, applyAction, initialState, validateState, type State } from '../lib/domain.ts';
import { HOT_DAYS, partition } from '../lib/archive.ts';

/** Stato fittizio di `days` giorni (anche per scripts/bench-version-row.ts, G2-2). */
export function synthetic(days:number):State{
 const state=initialState();
 for(let p=0;p<350;p++)state.products.push({id:`p${p}`,code:`PRV${String(p).padStart(5,'0')}`,name:`Articolo fittizio ${p} 12 x 50 g`,kind:p%3===0?'raw':'finished',unit:'CRT',unitsPerBox:1,minStock:10,category:'Prova',priceLists:{'3':1.5,'5':2.25}});
 let a=0;
 const audit=(day:string,action:string,detail:string)=>state.audit.push({id:`a${a++}`,at:`${day}T08:00:00.000Z`,action,detail,actor:'utente-prova'});
 for(let d=0;d<days;d++){
  const day=new Date(Date.UTC(2026,0,1)+d*86400000).toISOString().slice(0,10);
  for(let r=0;r<10;r++){const id=`l${d}-${r}`;state.lots.push({id,productId:`p${(d*10+r)%350}`,code:`L${d}${r}`,expiry:'2099-12-31',area:['Area A','Area B','Area C'][r%3],quantity:500,blocked:0});audit(day,'lot.receive','Carico manuale: 500 CRT · PRV00001 · lotto L1 · Area A.');}
  for(let o=0;o<20;o++){const lotId=`l${d}-${o%10}`;const shipped=d<days-2?20:0;state.orders.push({id:`o${d}-${o}`,customer:'Cliente fittizio',destination:'Destinazione fittizia',date:day,status:shipped?'dispatched':'reserved',lines:[{lotId,quantity:20,shipped}],documents:shipped?[{reference:'DDT-PROVA',at:`${day}T09:00:00.000Z`,quantities:[{lotId,quantity:20}]}]:[] ,...(shipped?{documentRef:'DDT-PROVA'}:{})});if(shipped)state.lots.find(l=>l.id===lotId)!.quantity-=20;audit(day,'order.create','Ordine Cliente fittizio · Destinazione fittizia: merce prenotata, giacenza fisica invariata.');if(shipped)audit(day,'order.dispatch','Ordine Cliente fittizio: uscita completa, documento DDT-PROVA. Giacenza aggiornata una sola volta.');}
  for(let s=0;s<5;s++){state.sessions.push({id:`s${d}-${s}`,productId:'p1',productCode:'PRV00001',productName:'Articolo fittizio 1',unitsPerBox:1,day,operator:'Operatore prova',lotCode:`PL${d}${s}`,expiry:'2099-12-31',status:'closed',cartons:200,startedAt:`${day}T06:00:00.000Z`,closedAt:`${day}T07:00:00.000Z`,source:'manual',stockLoaded:false});audit(day,'production.close','Lavorazione salvata: PRV00001 · 200 cartoni.');}
 }
 return state;
}
const time=(fn:()=>void,runs=3)=>{let best=Infinity;for(let i=0;i<runs;i++){const t=performance.now();fn();best=Math.min(best,performance.now()-t);}return best;};
// La tabella si stampa solo eseguendo questo file; importandolo si usa solo synthetic.
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
const rows=[];
for(const days of [5,30,90,180,365]){
 const state=synthetic(days);const payload=JSON.stringify(state);
 const parseValidate=time(()=>validateState(JSON.parse(payload)));
 const act=time(()=>JSON.stringify(applyAction(state,{type:'lot.block',lotId:state.lots[0].id,blocked:0},{now:'2026-06-01T10:00:00.000Z'})));
 const today=addDays('2026-01-01',days-1);const split=partition(state,today);const hot=JSON.stringify(split.hot);
 const hotApply=time(()=>JSON.stringify(partition(applyAction(split.hot,{type:'lot.block',lotId:split.hot.lots[0].id,blocked:0},{now:`${today}T10:00:00.000Z`}),today).hot));
 rows.push({days,lots:state.lots.length,orders:state.orders.length,sessions:state.sessions.length,audit:state.audit.length,kB:Math.round(payload.length/1024),overLimit:payload.length>2_000_000,parseValidateMs:+parseValidate.toFixed(1),applyActionMs:+act.toFixed(1),hotKB:Math.round(hot.length/1024),archivedRows:split.rows.length+split.audit.length,hotApplyMs:+hotApply.toFixed(1)});
}
console.table(rows);

/*
 * Carichi (dal 11/12/2026): peso dello stato operativo con ordini partiti con documento e carico (doc, load, pronto
 * con le pedane), 350 articoli, 300 clienti, 20 mezzi, saldi EPAL e indice dei numeri di 2 anni (20 documenti al giorno).
 * hotKB per giorni di ordini chiusi tenuti (valvola manuale 30/21/14/10/7); parseValidateMs sullo stato con 30 giorni.
 */
function carichi(lines:number,perDay:number,days=30):State{
 const today='2026-12-10';const uid=(p:string,n:number)=>`${p}-${String(n).padStart(8,'0')}-4000-8000-000000000000`;
 const state=initialState();
 for(let p=0;p<350;p++)state.products.push({id:uid('prod',p),code:`PRV${String(p).padStart(5,'0')}`,name:`Articolo fittizio ${p} 12 x 50 g`,kind:'finished',unit:'CRT',unitsPerBox:1,minStock:10,category:'Prova',...(p%5===0?{cartonsPerLayer:8,layersPerPallet:5}:{})});
 for(let l=0;l<700;l++)state.lots.push({id:uid('lott',l),productId:uid('prod',l%350),code:`26${1100+(l%30)}`,expiry:'2099-12-31',area:['Area A','Area B','Area C'][l%3],quantity:1000,blocked:0});
 state.customers=Array.from({length:300},(_,c)=>({id:uid('clie',c),code:String(8000+c),name:`Cliente fittizio ${c} S.r.l.`,legalAddress:`Via fittizia ${c}`,legalCap:'00100',legalCity:'Città fittizia',legalProvince:'RM',delivery:'noi' as const,addresses:[{id:uid('indi',c),label:'Magazzino',address:`Via delle Consegne ${c}, 00100 Città fittizia`}],phone:`+39 06 000 ${String(c).padStart(4,'0')}`,email:`ordini${c}@prova.invalid`,deliveryWindow:'06:00-08:00',active:true}));
 state.vehicles=Array.from({length:20},(_,v)=>({id:uid('mezz',v),name:`Furgone fittizio ${v+1}`,plate:`PRV${String(v).padStart(4,'0')}`,slots:8,atpClass:'FRC',atpNumber:`ATP-${v}`,atpExpiry:'2027-12',active:true}));
 state.epal=Object.fromEntries(state.customers.map((c,i)=>[c.id,{balance:i%7,firstAt:'2025-01-02',lastAt:today,started:true as const}]));
 state.docIndex={'D|2025':Array.from({length:7300},(_,i)=>String(i+1)),'D|2026':Array.from({length:6880},(_,i)=>String(i+1))};
 let n=0;
 for(let d=days-1;d>=1;d--){const day=addDays(today,-d);for(let o=0;o<perDay;o++){
  const k=n++;const c=state.customers[(k*7)%300];const v=state.vehicles[o%20];const at=`${day}T05:30:00.000Z`;const reference=`DDT ${1000+k} del ${day.split('-').reverse().join('/')}`;
  const rows=Array.from({length:lines},(_,i)=>({lotId:uid('lott',(k*7+i*13)%700),quantity:12+(i%5)*6}));
  state.orders.push({id:uid('ordi',k),customer:c.name,customerId:c.id,customerCode:c.code,delivery:'noi',deliveryAddress:c.addresses[0].address,deliveryAddressId:c.addresses[0].id,destination:c.addresses[0].address,date:day,status:'dispatched',closedAt:at,documentRef:reference,lines:rows.map(r=>({...r,shipped:r.quantity})),
   documents:[{reference,at,n:1,quantities:rows,prepared:{n:1,at,lines:rows.map(r=>({lotId:r.lotId,quantity:r.quantity,open:r.quantity})),pallets:2},doc:{kind:'DDT',number:String(1000+k),date:day},load:{pallets:2,epalOut:2,epalIn:1,vehicleId:v.id,vehicleName:v.name,plate:v.plate,atpClass:'FRC',atpExpiry:'2027-12',driver:'Autista fittizio',tempC:-21.5,tempBoxC:-20,clean:true,receipt:true,day,stop:(o%9)+1}}]});
 }}
 return state;
}
const carichiRows=[];
for(const lines of [8,15,30])for(const perDay of [5,10,20]){
 const state=carichi(lines,perDay);const hot=partition(state,'2026-12-10',{orderDays:30}).hot;const payload=JSON.stringify(hot);
 const row:Record<string,number|boolean>={lines,perDay,orders:state.orders.length};
 for(const orderDays of [30,21,14,10,7])row[`hotKB${orderDays}`]=Math.round(new TextEncoder().encode(JSON.stringify(partition(state,'2026-12-10',{orderDays}).hot)).length/1024);
 row.overLimit30=payload.length>2_000_000;row.parseValidateMs=+time(()=>validateState(JSON.parse(payload))).toFixed(1);
 carichiRows.push(row);
}
console.log('carichi');
console.table(carichiRows);

/*
 * Tempi (rifinitura 2, 11/12/2026): il caso peggiore è il piano gratuito di Cloudflare, 10 ms di CPU per richiesta.
 * Stati sintetici di circa 1,3, 1,6 e 1,8 MB (dati dei carichi più ordini chiusi da 1 a 29 giorni, lavorazione attiva
 * contata dal ponte). Millisecondi, mediana di 20 giri, in Node: JSON.parse + validateState, applyAction della chiusura
 * dal ponte, partition normale, partition della valvola (orderDays 7), JSON.stringify. Poi, con lo stato da 1,8 MB,
 * commit() su D1 locale (Miniflare, lo stesso motore di tests/carichi-api.test.ts): una chiusura dal ponte e un
 * salvataggio dall'ufficio (con la valvola), mediana di 10. Stima: il Worker vero è più lento del PC.
 */
const TODAY='2026-12-10';const NOW_BENCH=`${TODAY}T10:00:00.000Z`;
const DEVICE={id:'dispositivo-prova',line:'linea-1'};
function sized(target:number):State{
 const base=carichi(15,10,1);
 base.carichi={hotOrderDays:30};base.settings={...(base.settings??{}),productionArea:'Area A'};
 const started=applyAction(base,{type:'production.start',ident:'P1',code:'PRV00001',operator:'Operatore fittizio',lotCode:'261210',expiry:'2027-12-10',counting:'device'},{now:NOW_BENCH,devicesEnabled:true});
 const state={...started,audit:[]};
 const uid=(p:string,n:number)=>`${p}-${String(n).padStart(8,'0')}-4000-8000-000000000000`;
 let k=0;let size=JSON.stringify(state).length;
 while(size<target){
  const day=addDays(TODAY,-(1+(k%29)));const c=state.customers![(k*7)%300];const v=state.vehicles![k%20];const at=`${day}T05:30:00.000Z`;const reference=`DDT ${1000+k} del ${day.split('-').reverse().join('/')}`;
  const rows=Array.from({length:15},(_,i)=>({lotId:uid('lott',(k*7+i*13)%700),quantity:12+(i%5)*6}));
  const order:State['orders'][number]={id:uid('ordx',k),customer:c.name,customerId:c.id,customerCode:c.code,delivery:'noi',deliveryAddress:c.addresses[0].address,deliveryAddressId:c.addresses[0].id,destination:c.addresses[0].address,date:day,status:'dispatched',closedAt:at,documentRef:reference,lines:rows.map(r=>({...r,shipped:r.quantity})),
   documents:[{reference,at,n:1,quantities:rows,prepared:{n:1,at,lines:rows.map(r=>({lotId:r.lotId,quantity:r.quantity,open:r.quantity})),pallets:2},doc:{kind:'DDT',number:String(1000+k),date:day},load:{pallets:2,epalOut:2,epalIn:1,vehicleId:v.id,vehicleName:v.name,plate:v.plate,day,stop:(k%9)+1}}]};
  state.orders.push(order);size+=JSON.stringify(order).length+1;k++;
 }
 validateState(state);
 return state;
}
const median=(fn:()=>unknown,runs:number)=>{const out:number[]=[];for(let i=0;i<runs;i++){const t=performance.now();fn();out.push(performance.now()-t);}out.sort((a,b)=>a-b);return +out[Math.floor(runs/2)].toFixed(1);};
const closeAction=(state:State,n:number)=>({type:'production.deviceClose' as const,sessionId:state.sessions.find(s=>s.status==='active')!.id,eventId:`evt_bench_${n}`,cartons:40,counterStart:1000,counterEnd:1040,closedAt:NOW_BENCH});
const tempiRows:{MB:string;orders:number;parseValidateMs:number;closeApplyMs:number;partitionMs:number;valveMs:number;stringifyMs:number}[]=[];let heaviest:State|undefined;
// 1,82 MB: appena sopra la soglia della valvola (EMERGENCY_STATE_BYTES), così il salvataggio dall'ufficio la fa girare.
for(const target of [1_300_000,1_600_000,1_820_000]){
 const state=sized(target);const payload=JSON.stringify(state);heaviest=state;
 let n=0;
 tempiRows.push({MB:(new TextEncoder().encode(payload).length/1_000_000).toFixed(2),orders:state.orders.length,
  parseValidateMs:median(()=>validateState(JSON.parse(payload)),20),
  closeApplyMs:median(()=>applyAction(state,closeAction(state,n++),{now:NOW_BENCH,actor:'dispositivo:prova',device:DEVICE,devicesEnabled:true}),20),
  partitionMs:median(()=>partition(state,TODAY),20),
  valveMs:median(()=>partition(state,TODAY,{orderDays:7}),20),
  stringifyMs:median(()=>JSON.stringify(state),20)});
}
console.log('tempi (Node, ms, mediana di 20)');
console.table(tempiRows);
// In evidenza per il testo della PR (piano, istruzione 5): partition normale oltre 5 ms e chiusura dal ponte contro i 10 ms.
const span=(key:'partitionMs'|'closeApplyMs')=>{const v=tempiRows.map(r=>r[key]);return {min:Math.min(...v),max:Math.max(...v),mid:[...v].sort((a,b)=>a-b)[Math.floor(v.length/2)]};};
const part=span('partitionMs');const close=span('closeApplyMs');
if(part.max>5)console.log(`IN EVIDENZA (rischio per il capo-squadra): partition normale oltre 5 ms (${part.min}–${part.max} ms) sul PC.`);
if(close.mid>10)console.log(`IN EVIDENZA (rischio per il capo-squadra): applyAction della chiusura circa ${Math.round(close.mid)} ms (${close.min}–${close.max} ms), cioè ${Math.round(close.mid/10)} volte il limite gratuito di 10 ms.`);

const { miniflareDb } = await import('../tests/helpers/d1.ts');
const { commit } = await import('../lib/server/workspace.ts');
const t=await miniflareDb();
try{
 const seed=JSON.stringify(heaviest!);
 const reset=async()=>{await t.db.prepare('INSERT INTO workspaces (id, payload, version, request_ids, updated_at) VALUES (?, ?, 1, ?, ?) ON CONFLICT (id) DO UPDATE SET payload = excluded.payload').bind('prima-colazione',seed,'[]','2026-01-01T00:00:00.000Z').run();};
 const timed=async(runs:number,fn:(i:number)=>Promise<{ok:boolean;error?:string}>)=>{const out:number[]=[];for(let i=0;i<runs;i++){await reset();const t0=performance.now();const r=await fn(i);out.push(performance.now()-t0);if(!r.ok)throw new Error(r.error);}out.sort((a,b)=>a-b);return +out[Math.floor(runs/2)].toFixed(1);};
 const version=async()=>Number((await t.raw("SELECT version FROM workspaces WHERE id = 'prima-colazione'"))[0].version);
 const deviceMs=await timed(10,async i=>commit(t.db,{action:closeAction(heaviest!,i),expectedVersion:null,requestId:`dbenchclose${i}`,actor:'dispositivo:prova',device:DEVICE,devicesEnabled:true}));
 const officeMs=await timed(10,async i=>commit(t.db,{action:{type:'carichi.update',settings:{epalValueCents:900}},expectedVersion:await version(),requestId:`benchufficio${i}`,actor:'utente-prova'}));
 console.log('tempi su D1 locale (Miniflare, commit, ms, mediana di 10)');
 const archived=Number((await t.raw("SELECT count(*) AS n FROM workspace_archive WHERE kind = 'order'"))[0].n);
 console.table([{MB:tempiRows.at(-1)!.MB,deviceCloseCommitMs:deviceMs,officeSaveCommitMs:officeMs,valveArchivedOrders:archived}]);
}finally{await t.close();}
console.log('Stima: il Worker vero è più lento del PC. Sul piano gratuito il limite è 10 ms di CPU per richiesta.');

/*
 * Flusso completo (pezzo F13, 15/12/2026): stato operativo a fine anno con ordini scritti dalle azioni vere del flusso
 * (scripts/bench-archive.ts, simulate: conferma del carico con due pedane, prezzi congelati, documento, scarico automatico,
 * una uscita con la consegna su 5 con la seconda versione delle pedane). Gli ordini dell'ultimo giorno vero si ripetono
 * per i giorni lavorativi degli ordini chiusi a portata di mano (14 o 7 giorni di calendario, oggi compreso, come partition), le lavorazioni per 30
 * giorni (HOT_DAYS), con l'indice dei numeri dei documenti di un anno (313 giorni lavorativi). Criterio: sotto 1,2 MB.
 */
const flow=await import('./bench-archive.ts');
const flowRows:Record<string,number|string|boolean>[]=[];
// Copia di un ordine o di una lavorazione per un altro giorno: id nuovo, date del giorno, numero del documento diverso;
// lotti, clienti e mezzo restano quelli veri (lo stato si controlla con validateState).
const clone=<T extends {id:string},>(x:T,from:string,day:string,k:number):T=>{
 const y=JSON.parse(JSON.stringify(x).replaceAll(from,day)) as T&{documents?:{doc?:{number:string}}[]};
 y.id=`${x.id}-${k}`;for(const d of y.documents??[])if(d.doc)d.doc.number=`${d.doc.number}-${k}`;
 return y;
};
for(const lines of [8,15]){
 const sim=await flow.simulate({realDays:3,perDay:30,lines,hotDays:14});
 const lastDay=sim.workdays.at(-1)!;
 const dayOrders=sim.state.orders.filter(o=>o.createdAt?.startsWith(lastDay));
 const daySessions=sim.state.sessions.filter(s=>s.day===lastDay);
 const year=flow.workdaysOf(365);const end=year.at(-1)!;
 for(const perDay of [10,20,30])for(const hotDays of [14,7]){
  const hotWork=year.filter(d=>d>=addDays(end,-hotDays));const sessionWork=year.filter(d=>d>=addDays(end,-HOT_DAYS));
  const orders=hotWork.flatMap((day,k)=>dayOrders.slice(0,perDay).map(o=>clone(o,lastDay,day,k+1)));
  const sessions=sessionWork.flatMap((day,k)=>daySessions.map(s=>clone(s,lastDay,day,k+1)));
  const state=flow.yearDocIndex({...sim.state,orders,sessions},perDay,year.length);
  const payload=JSON.stringify(state);const size=new TextEncoder().encode(payload).length;
  flowRows.push({lines,perDay,hotDays,orders:orders.length,KB:Math.round(size/1000),sotto12:size<flow.STATE_LIMIT,parseValidateMs:+time(()=>validateState(JSON.parse(payload))).toFixed(1)});
 }
}
console.log('flusso completo: stato a fine anno (KB = migliaia di byte; criterio sotto 1.200 KB)');
console.table(flowRows);
}
