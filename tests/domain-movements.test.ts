import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, applyAction, availableForLot, productTotals, reservedForLot, stockIndex, expiringLots, addDays, productionSummary, productionDay, upgradeState, validateState, DomainError, type State, type Action } from '../lib/domain.ts';

let sequence=0;
const context={now:'2026-11-07T10:00:00.000Z',id:()=>`id-${++sequence}`};
const act=(state:State,action:Action,extra={})=>applyAction(state,action,{...context,...extra});
const today='2026-11-07';
function fixture(quantity=150){
 let state=act(initialState(),{type:'product.add',product:{code:'00123',name:'Prodotto fittizio',kind:'finished',unit:'CRT',unitsPerBox:1,minStock:0}});
 state=act(state,{type:'lot.receive',lot:{productId:state.products[0].id,code:'LOT-A',expiry:'2026-12-31',area:'Area A',quantity}});
 state.settings={productionArea:'Area A'}; // production loads into an area chosen explicitly
 return state;
}
/** Physical balance must always equal the sum of explicit moves since the empty workspace. */
function assertLedger(state:State){
 const sums=new Map<string,number>();
 for(const entry of state.audit)for(const m of entry.moves??[])sums.set(m.lotId,(sums.get(m.lotId)??0)+m.delta);
 for(const lot of state.lots)assert.equal(sums.get(lot.id)??0,lot.quantity,`lotto ${lot.code} ${lot.area}`);
}

test('scenario 4: 150 present, 2 blocked, order 30 → 118; prepare; ship 20; cancel; invoice',()=>{
 let state=fixture();const lotId=state.lots[0].id;
 state=act(state,{type:'lot.block',lotId,blocked:2});
 state=act(state,{type:'order.create',order:{delivery: 'noi', customer:'Cliente prova',destination:'Destinazione prova',date:today,lines:[{lotId,quantity:30}]}});
 assert.equal(availableForLot(state,lotId,today),118);assert.equal(state.lots[0].quantity,150);
 const orderId=state.orders[0].id;
 state=act(state,{type:'order.prepare',orderId});assert.equal(state.lots[0].quantity,150);assert.equal(availableForLot(state,lotId,today),118);
 state=act(state,{type:'order.dispatch',orderId,documentRef:'DDT-1',quantities:[{lotId,quantity:20}],note:'Residuo con il prossimo giro'});
 assert.equal(state.lots[0].quantity,130);assert.equal(reservedForLot(state,lotId),10);assert.equal(availableForLot(state,lotId,today),118);
 state=act(state,{type:'order.cancel',orderId});assert.equal(availableForLot(state,lotId,today),128);assert.equal(state.orders[0].lines[0].shipped,20);
 state=act(state,{type:'order.document',orderId,documentRef:'FATT-1'});assert.equal(state.lots[0].quantity,130);assert.equal(availableForLot(state,lotId,today),128);
 assertLedger(state);
});

test('stockIndex equals per-lot and per-product functions',()=>{
 let state=fixture();const lotId=state.lots[0].id;
 state=act(state,{type:'lot.transfer',lotId,quantity:40,area:'Area B'});
 state=act(state,{type:'order.create',order:{delivery: 'noi', customer:'C',destination:'D',date:today,lines:[{lotId,quantity:25},{lotId:state.lots[1].id,quantity:5}]}});
 state=act(state,{type:'lot.block',lotId:state.lots[1].id,blocked:3});
 const index=stockIndex(state,today);
 for(const lot of state.lots){assert.equal(index.lot(lot.id).available,availableForLot(state,lot.id,today));assert.equal(index.lot(lot.id).reserved,reservedForLot(state,lot.id));}
 assert.deepEqual(index.totals(state.products[0].id),productTotals(state,state.products[0].id,today));
 assert.deepEqual(index.totals(state.products[0].id),{present:150,blocked:3,reserved:30,available:117,expired:0});
});

test('scrap, internal consumption and returns are explicit moves; no hidden balance change',()=>{
 let state=fixture();const lotId=state.lots[0].id;
 state=act(state,{type:'lot.block',lotId,blocked:10});
 assert.throws(()=>act(state,{type:'lot.scrap',lotId,quantity:11,fromBlocked:true,reason:'Danneggiato',responsible:'Resp'}),/bloccata/);
 state=act(state,{type:'lot.scrap',lotId,quantity:4,fromBlocked:true,reason:'Cartoni schiacciati',responsible:'Resp'});
 assert.equal(state.lots[0].quantity,146);assert.equal(state.lots[0].blocked,6);
 assert.throws(()=>act(state,{type:'lot.scrap',lotId,quantity:1,fromBlocked:false,reason:'',responsible:'Resp'}),/Motivo/);
 state=act(state,{type:'order.create',order:{delivery: 'noi', customer:'C',destination:'D',date:today,lines:[{lotId,quantity:100}]}});
 assert.throws(()=>act(state,{type:'lot.consume',lotId,quantity:141,reason:'Assaggi',responsible:'Resp'}),/non bloccata/);
 state=act(state,{type:'lot.consume',lotId,quantity:40,reason:'Prove di laboratorio',responsible:'Resp'});
 assert.equal(state.lots[0].quantity,106);assert.equal(availableForLot(state,lotId,today),0);
 // Collaudo giro 1: il reso non si mescola alla merce buona dello stesso lotto; va in «Resi – quarantena», bloccato.
 assert.throws(()=>act(state,{type:'lot.return',lot:{productId:state.products[0].id,code:'LOT-A',expiry:'2026-12-31',area:'Area A',quantity:5},reason:'Reso cliente',reference:'Reso 1'}),/Resi – quarantena/);
 state=act(state,{type:'lot.return',lot:{productId:state.products[0].id,code:'LOT-A',expiry:'2026-12-31',area:'',quantity:5},reason:'Reso cliente',reference:'Reso 1'});
 assert.equal(state.lots[0].quantity,106);assert.equal(state.lots[0].blocked,6);assert.equal(availableForLot(state,lotId,today),0);
 const back=state.lots.find(l=>l.area==='Resi – quarantena')!;assert.deepEqual([back.code,back.quantity,back.blocked,back.returnRef],['LOT-A',5,5,'Reso 1']);
 assert.throws(()=>act(state,{type:'lot.scrap',lotId,quantity:1,fromBlocked:undefined as unknown as boolean,reason:'x',responsible:'y'}),/bloccata/);
 assert.deepEqual(state.audit.filter(a=>a.moves).map(a=>a.moves![0].kind),['receive','scrap','consume','return']);
 assertLedger(state);
});

test('expired lots: no reservation, no consumption, scrap allowed',()=>{
 const state=fixture();const lotId=state.lots[0].id;const later={now:'2027-02-01T10:00:00.000Z'};
 assert.throws(()=>act(state,{type:'order.create',order:{delivery: 'noi', customer:'C',destination:'D',date:'2027-02-01',lines:[{lotId,quantity:1}]}},later),/scaduto/);
 assert.throws(()=>act(state,{type:'lot.consume',lotId,quantity:1,reason:'x',responsible:'y'},later),/scaduto/);
 const scrapped=act(state,{type:'lot.scrap',lotId,quantity:150,fromBlocked:false,reason:'Scaduto',responsible:'Resp'},later);assert.equal(scrapped.lots[0].quantity,0);
});

test('transfers keep the plant total and are recorded as paired moves',()=>{
 let state=fixture();const lotId=state.lots[0].id;
 state=act(state,{type:'lot.transfer',lotId,quantity:50,area:'Area B'});state=act(state,{type:'lot.transfer',lotId:state.lots[1].id,quantity:20,area:'Area A'});
 assert.equal(productTotals(state,state.products[0].id,today).present,150);assertLedger(state);
});

test('Europe/Rome calendar: expiring lots within 7 days use calendar days, not UTC 24h windows',()=>{
 assert.equal(addDays('2026-10-24',7),'2026-10-31');assert.equal(addDays('2026-03-28',1),'2026-03-29');assert.equal(addDays('2026-12-31',1),'2027-01-01');
 let state=fixture();
 state=act(state,{type:'lot.receive',lot:{productId:state.products[0].id,code:'LOT-B',expiry:'2026-11-14',area:'Area A',quantity:1}});
 state=act(state,{type:'lot.receive',lot:{productId:state.products[0].id,code:'LOT-C',expiry:'2026-11-15',area:'Area A',quantity:1}});
 // 23:30 UTC on 6 Nov is already 7 Nov in Rome: limit is 14 Nov (included), 15 Nov excluded.
 const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome'}).format(new Date('2026-11-06T23:30:00Z'));
 assert.equal(day,'2026-11-07');
 assert.deepEqual(expiringLots(state,day).map(l=>l.code),['LOT-B']);
 // DST end (25 Oct 2026): a day of 25 hours does not shift the window.
 assert.deepEqual(expiringLots(state,'2026-11-08').map(l=>l.code).sort(),['LOT-B','LOT-C']);
});

test('scenario 7: production A 200 and B 150, totals per article, history kept, no unknown code or second session',()=>{
 let state=act(initialState(),{type:'product.import',mode:'skip',products:[{code:'A1',name:'Articolo A',kind:'finished',unit:'CRT',unitsPerBox:1,minStock:0},{code:'B1',name:'Articolo B',kind:'finished',unit:'confezioni',unitsPerBox:12,minStock:0}]});
 state=act(state,{type:'settings.update',settings:{productionArea:'Cella'}});
 const start=(code:string,lotCode:string)=>({type:'production.start' as const,ident:'P1',code,operator:'Operatore prova',lotCode,expiry:'2026-12-31'});
 assert.throws(()=>act(state,start('ZZZ','261101')),/Codice sconosciuto/);
 state=act(state,start('A1','261101'));assert.throws(()=>act(state,start('B1','261102')),/Chiudi e salva/);
 state=act(state,{type:'production.count',sessionId:state.sessions[0].id,cartons:200});state=act(state,{type:'production.close',sessionId:state.sessions[0].id});
 state=act(state,start('B1','261102'));assert.equal(state.sessions[1].cartons,0);
 state=act(state,{type:'production.count',sessionId:state.sessions[1].id,cartons:150});state=act(state,{type:'production.close',sessionId:state.sessions[1].id,scrapCartons:3,note:'Cartoni aperti'});
 const rows=productionSummary(state.sessions,today,today);
 assert.equal(rows.length,2);assert.equal(rows.reduce((n,r)=>n+r.confirmedCartons,0),350);
 assert.deepEqual(rows.map(r=>[r.productCode,r.confirmedCartons,r.scrapCartons,r.unit]),[['A1',200,0,'CRT'],['B1',150,3,'confezioni']]);
 // Each close loads its good cartons (read − scrap) into its own lot, with a 'produce' move.
 assert.deepEqual(state.sessions.map(s=>[s.stockLoaded,s.loadedQuantity]),[[true,200],[true,147*state.sessions[1].unitsPerBox]]);
 assert.deepEqual(state.lots.map(l=>l.quantity),[200,147*state.sessions[1].unitsPerBox]);
 assert.ok(state.audit.filter(a=>a.action==='production.close').every(a=>a.moves?.[0]?.kind==='produce'));
 assert.throws(()=>act(state,{type:'production.close',sessionId:state.sessions[1].id}),/già stata salvata/);
});

test('scenario 8: session day comes from the Rome start, also across midnight and DST',()=>{
 let state=act(initialState(),{type:'product.add',product:{code:'A1',name:'A',kind:'finished',unit:'CRT',unitsPerBox:1,minStock:0}});
 state=applyAction(state,{type:'production.start',ident:'P1',code:'A1',operator:'O',lotCode:'261024',expiry:'2026-12-31'},{...context,now:'2026-10-24T21:50:00.000Z'});
 assert.equal(state.sessions[0].day,'2026-10-24');
 state=applyAction(state,{type:'production.close',sessionId:state.sessions[0].id},{...context,now:'2026-10-25T01:30:00.000Z'});
 assert.equal(state.sessions[0].day,'2026-10-24');assert.equal(productionSummary(state.sessions,'2026-10-25').length,0);
 state=applyAction(state,{type:'production.start',ident:'P1',code:'A1',operator:'O',lotCode:'261025',expiry:'2026-12-31'},{...context,now:'2026-10-24T22:10:00.000Z'});
 assert.equal(state.sessions[1].day,'2026-10-25');
});

test('device sessions: only the authenticated bridge closes them once; manual counts and silent closes refused',()=>{
 let state=act(initialState(),{type:'product.add',product:{code:'A1',name:'A',kind:'finished',unit:'CRT',unitsPerBox:1,minStock:0}});
 state=act(state,{type:'settings.update',settings:{productionArea:'Cella'}});
 const start={type:'production.start' as const,ident:'P1',code:'A1',operator:'O',lotCode:'261101',expiry:'2026-12-31',counting:'device' as const};
 assert.throws(()=>act(state,start),/Nessun ponte/);
 state=act(state,start,{devicesEnabled:true});const sessionId=state.sessions[0].id;assert.equal(state.sessions[0].source,'device');
 assert.throws(()=>act(state,{type:'production.count',sessionId,cartons:1}),/fotocellule/);
 assert.throws(()=>act(state,{type:'production.close',sessionId}),/motivo della chiusura manuale/);
 const close:Action={type:'production.deviceClose',sessionId,eventId:'evt_000001',cartons:200,counterStart:4294967200,counterEnd:104,counterModulo:4294967296,closedAt:'2026-11-07T10:00:00.000Z',anomalies:['arretramento']};
 assert.throws(()=>act(state,close),/ponte autenticato/);
 assert.throws(()=>act(state,{...close,cartons:199} as Action,{device:{id:'dev_1'}}),/non coerenti/);
 assert.throws(()=>act(state,{type:'lot.block',lotId:'x',blocked:0},{device:{id:'dev_1'}}),/soltanto la chiusura/);
 const closed=act(state,close,{device:{id:'dev_1'}});
 assert.equal(closed.sessions[0].cartons,200);assert.equal(closed.sessions[0].closedBy,'device');assert.deepEqual(closed.sessions[0].device!.anomalies,['arretramento']);assert.equal(closed.lots.length,1);assert.equal(closed.lots[0].quantity,200);
 try{act(closed,close,{device:{id:'dev_1'}});assert.fail('expected');}catch(error){assert.ok(error instanceof DomainError);assert.equal(error.code,'session-closed');}
 assert.throws(()=>act(state,{type:'production.close',sessionId,override:'Ponte guasto'}),/Cartoni contati a mano/,'a manual close of a photocell run needs the hand count');
 const override=act(state,{type:'production.close',sessionId,override:'Ponte guasto, conteggio a mano su foglio',cartons:180});
 assert.equal(override.sessions[0].cartons,180);assert.equal(override.lots.find(l=>l.id===override.sessions[0].loadedLotId)!.quantity,180,'hand count loaded');
 assert.equal(override.sessions[0].closedBy,'manual-override');
 try{act(override,close,{device:{id:'dev_1'}});assert.fail('expected');}catch(error){assert.equal((error as DomainError).code,'session-closed');}
});

test('upgradeState keeps structural locks and area limits when old rows leave the hot state',()=>{
 let state=act(initialState(),{type:'product.add',product:{code:'A1',name:'A',kind:'finished',unit:'CRT',unitsPerBox:1,minStock:0}});
 const lot={productId:state.products[0].id,code:'L',expiry:'2026-12-31',quantity:1};
 for(const area of ['A','B','C'])state=act(state,{type:'lot.receive',lot:{...lot,area}});
 const legacy=structuredClone(state);for(const p of legacy.products)delete p.inUse;delete legacy.areas;
 const upgraded=upgradeState(legacy);assert.equal(upgraded.products[0].inUse,true);assert.deepEqual(upgraded.areas,['A','B','C']);
 assert.deepEqual(upgradeState(upgraded),upgraded,'idempotent');
 upgraded.lots=[];validateState(upgraded);
 assert.throws(()=>act(upgraded,{type:'lot.receive',lot:{...lot,area:'D'}}),/massimo 3/);
 assert.throws(()=>act(upgraded,{type:'product.update',productId:upgraded.products[0].id,product:{...upgraded.products[0],unit:'pezzi'}}),/è già stato usato/);
});

test('import update without kind/minStock columns keeps stored values; new rows default to finished/0',()=>{
 let state=act(initialState(),{type:'product.add',product:{code:'R1',name:'Materia prima',kind:'raw',unit:'KG',unitsPerBox:1,minStock:40}});
 state=act(state,{type:'product.import',mode:'update',products:[{code:'R1',name:'Materia prima rinominata',unit:'KG',unitsPerBox:1} as never,{code:'N1',name:'Nuovo',unit:'CRT',unitsPerBox:1} as never]});
 assert.equal(state.products[0].kind,'raw');assert.equal(state.products[0].minStock,40);assert.equal(state.products[0].name,'Materia prima rinominata');
 assert.equal(state.products[1].kind,'finished');assert.equal(state.products[1].minStock,0);
});

test('production summary flags manual closes of bridge sessions and bridge anomalies as to verify',()=>{
 let state=act(initialState(),{type:'product.add',product:{code:'A1',name:'A',kind:'finished',unit:'CRT',unitsPerBox:1,minStock:0}});
 state=act(state,{type:'production.start',ident:'P1',code:'A1',operator:'O',lotCode:'261101',expiry:'2026-12-31',counting:'device'},{devicesEnabled:true});
 state=act(state,{type:'production.close',sessionId:state.sessions[0].id,override:'Ponte guasto',cartons:10});
 assert.equal(productionSummary(state.sessions)[0].toVerify,1);
});

test('daily production sheet: chronological flow, repeated article counted per run, totals of the day',()=>{
 let state=act(initialState(),{type:'product.import',mode:'skip',products:[{code:'A1',name:'Articolo A',kind:'finished',unit:'CRT',unitsPerBox:1,minStock:0},{code:'B1',name:'Articolo B',kind:'finished',unit:'confezioni',unitsPerBox:12,minStock:0}]});
 const run=(code:string,lot:string,cartons:number,start:string,end?:string)=>{
  state=applyAction(state,{type:'production.start',ident:'P1',code,operator:'Operatore prova',lotCode:lot,expiry:'2026-12-31'},{...context,now:start});
  const id=state.sessions.at(-1)!.id;
  if(cartons)state=applyAction(state,{type:'production.count',sessionId:id,cartons},{...context,now:start});
  if(end)state=applyAction(state,{type:'production.close',sessionId:id},{...context,now:end});
 };
 // Rome time = UTC+1 in November: 10:00 → 09:00Z. The previous day must not be counted.
 run('A1','261112',99,'2026-11-12T09:00:00.000Z','2026-11-12T10:00:00.000Z');
 run('A1','261113',54,'2026-11-13T09:00:00.000Z','2026-11-13T09:40:00.000Z');
 run('B1','261013',30,'2026-11-13T10:00:00.000Z','2026-11-13T10:50:00.000Z');
 run('A1','261113',40,'2026-11-13T12:00:00.000Z','2026-11-13T13:00:00.000Z');
 run('B1','261013',12,'2026-11-13T14:00:00.000Z');
 const sheet=productionDay(state.sessions,'2026-11-13');
 assert.deepEqual(sheet.flow.map(r=>[r.productCode,r.cartons,r.runOfProduct,r.runsOfProduct,r.status]),[['A1',54,1,2,'closed'],['B1',30,1,2,'closed'],['A1',40,2,2,'closed'],['B1',12,2,2,'active']]);
 assert.deepEqual(sheet.byProduct.map(p=>[p.productCode,p.runs,p.confirmedCartons,p.activeCartons,p.lots]),[['A1',2,94,0,['261113']],['B1',2,30,12,['261013']]]);
 assert.deepEqual(sheet.totals,{runs:4,products:2,repeated:2,confirmedCartons:124,activeCartons:12,scrapCartons:0});
 assert.equal(productionDay(state.sessions,'2026-11-12').totals.confirmedCartons,99);
});

test('foglio del giorno: archivi di prima della regola «un lotto al giorno» mostrano ancora tutti i lotti',()=>{
 let state=act(initialState(),{type:'product.add',product:{code:'A1',name:'A',kind:'finished',unit:'CRT',unitsPerBox:1,minStock:0}});
 state=applyAction(state,{type:'production.start',ident:'P1',code:'A1',operator:'O',lotCode:'261113',expiry:'2026-12-31'},{...context,now:'2026-11-13T09:00:00.000Z'});
 state=applyAction(state,{type:'production.close',sessionId:state.sessions[0].id},{...context,now:'2026-11-13T09:30:00.000Z'});
 const legacy=structuredClone(state);legacy.sessions.push({...legacy.sessions[0],id:'legacy-2',lotCode:'261112',startedAt:'2026-11-13T10:00:00.000Z',closedAt:'2026-11-13T10:30:00.000Z'});
 assert.deepEqual(productionDay(legacy.sessions,'2026-11-13').byProduct[0].lots,['261113','261112']);
});
