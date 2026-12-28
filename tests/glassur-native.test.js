'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createGlassurBridge,SCHEMA}=require('../src/skills/glassur/native');
const {createGlassurClient}=require('../src/skills/glassur/client');
const family='a'.repeat(40),old='b'.repeat(40),target='c'.repeat(40);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function idle(f){
 // The scanner yields through a timer. Immediate turns can finish before that timer fires.
 for(let i=0;i<200&&f.client.busy();i++)await new Promise(resolve=>setTimeout(resolve,1));
 assert.equal(f.client.busy(),false);
}
function fixture(options={}){
 const messages=[],nodes=new Map();let client,bridge,externalBusy=false,allowMutation=true,imports=0,undos=0,mutations=0,executeCount=0,key=old;
 const page={id:'page',type:'PAGE',selection:[],children:[]};
 const frame={id:'frame',type:'FRAME',visible:true,children:[],parent:page};
 const node={id:'node',type:'INSTANCE',name:'Renamed',visible:true,opacity:1,children:[],parent:frame,content:'initial',variantProperties:{Checked:'True',View:'Default'},getMainComponentAsync:async()=>({key,parent:{type:'COMPONENT_SET',key:family,name:'Toggle'}})};
 const other={id:'other',type:'FRAME',visible:true,parent:page,children:[]};frame.children=[node];page.children=[frame,other];page.selection=[frame];
 for(const n of [page,frame,node,other])nodes.set(n.id,n);
 const catalog={scope:require('./fixtures/liquid-glass-scope.json'),sources:[{key:family,name:'Toggle',family:'toggle',stateModel:'checked-view',library:'Fixture',variants:[{key:old}]}],targets:[{id:'9085:2135',key:target,name:'LG Toggle',definitions:{},variants:[{key:target,properties:{IsSelected:'True',IsEnabled:'True'}}]}],dependencies:[],legacyDependencies:[]};
 const registry={platform:'iOS',scope:catalog.scope,migration:{catalog},families:[{key:family,variantKeys:[old],source:'catalog'}]};
 const api={fileKey:'working-file',currentPage:page,viewport:{scrollAndZoomIntoView(){}},getNodeByIdAsync:async id=>nodes.get(id),importComponentByKeyAsync:async()=>{imports++;return{id:'target',key:target,type:'COMPONENT'};},commitUndo(){},triggerUndo(){undos++;node.changed=false;},setCurrentPageAsync:async next=>{api.currentPage=next;bridge.selectionChanged();if(options.navigationWait)await options.navigationWait;},openExternal(){}};
 function createMigration(_api,_catalog,_loadTarget,_helpers,{guard}){
  const audit=async(n,source,_identity,manual={})=>{guard();return{targetKey:target,state:{content:n.content},sourceIdentity:{mainKey:key},placement:{parentId:n.parent.id,index:0},manual,manualFields:[],missingFields:[],warnings:[]};};
  return {audit,sameAudit:(a,b)=>JSON.stringify(a)===JSON.stringify(b),clearNodeCaches(){},async execute(n,source,previous){guard();executeCount++;if(options.executeWait)await options.executeWait;guard();if(!this.sameAudit(await audit(n,source),previous))throw Error('Source changed');if(options.preflightFailure)throw Error('Import failed');n.changed=true;if(options.mutationFailure)throw Object.assign(Error('Swap failed'),{mutated:true});return{targetKey:target};}};
 }
 bridge=createGlassurBridge({api,catalog,createMigration,readReview:async()=>{if(options.reviewFailure)throw Error('Результат ревью недоступен');return {roots:[frame],candidates:options.reviewCandidates||[{id:node.id,key:old}],registry};},readRegistry:async guard=>{if(options.registryFailure)throw Error('AUDIT_DATA_UNAVAILABLE');if(options.policyWait)await options.policyWait;guard();return options.missingMigration?Object.assign({},registry,{migration:undefined,migrationAvailability:options.migrationAvailability}):registry;},post:message=>{messages.push(message);client?.accept(message);},isBusy:()=>externalBusy,canMutate:()=>allowMutation,onMutation:()=>mutations++});
 client=createGlassurClient({catalog,send:message=>bridge.accept(message),isBusy:()=>externalBusy});client.setContext({channelId:'b2b',pickerLabel:'iOS'});
 return {client,bridge,api,node,page,frame,other,messages,nodes,setBusy:value=>{externalBusy=value;client.refresh();},setObservation:value=>{allowMutation=value;},changeIdentity:()=>{key='d'.repeat(40);},imports:()=>imports,undos:()=>undos,mutations:()=>mutations,executes:()=>executeCount,select(n){api.currentPage.selection=[n];bridge.selectionChanged();}};
}
test('scan and replacement use private native receipts; scan never imports preview targets',async()=>{
 const f=fixture();f.client.start();await idle(f);assert.equal(f.client.getState().rows.length,1);assert.equal(f.imports(),0);assert.equal(f.client.getState().rows[0].needsReview,false);assert(!('audit'in f.client.getState().rows[0]));
 f.client.replace();await idle(f);assert.equal(f.node.changed,true);assert.equal(f.client.getState().result.replaced,1);assert.equal(f.mutations(),1);assert.equal(f.undos(),0);
});
test('source text, identity and visibility changes block writes after the scan',async()=>{
 for(const change of [f=>{f.node.content='new';},f=>f.changeIdentity(),f=>{f.node.visible=false;}]){
  const f=fixture();f.client.start();await idle(f);change(f);f.client.replace();await idle(f);assert(!f.node.changed);assert.equal(f.undos(),0);
 }
});
test('preflight failure never undoes earlier work; a mutation failure rolls back once and stops',async()=>{
 for(const mutationFailure of [false,true]){
  const f=fixture(mutationFailure?{mutationFailure:true}:{preflightFailure:true});f.client.start();await idle(f);f.client.replace();await idle(f);
  assert(!f.node.changed);assert.equal(f.undos(),mutationFailure?1:0);assert.equal(f.client.getState().result.failed,1);
 }
});
test('another operation and missing page observation prevent replacement',async()=>{
 for(const mode of ['busy','observation']){
  const f=fixture();f.client.start();await idle(f);if(mode==='busy')f.setBusy(true);else f.setObservation(false);
  f.client.replace();await idle(f);assert.equal(f.executes(),0);assert(!f.node.changed);
 }
});
test('a platform change while reading discards old results and releases busy after completion',async()=>{
 let release;const policyWait=new Promise(resolve=>{release=resolve;});const f=fixture({policyWait});f.client.start();await tick();
 f.client.setContext({channelId:'b2b',pickerLabel:'Android'});assert.equal(f.client.getState().supported,false);assert.equal(f.client.busy(),true);
 release();await idle(f);assert.equal(f.client.getState().status,'idle');assert.equal(f.client.getState().rows.length,0);
});
test('a selection change while reading cancels the result; a fresh scan can start',async()=>{
 let release;const f=fixture({policyWait:new Promise(resolve=>{release=resolve;})});f.client.start();await tick();f.select(f.other);release();await idle(f);
 assert.equal(f.client.getState().stale,true);assert.equal(f.messages.filter(m=>m.event?.type==='scan-result').length,0);
 f.client.start();await idle(f);assert.equal(f.client.getState().status,'preview');assert.equal(f.client.getState().rows.length,0);
});
test('focus keeps the plan; Stay restores roots and Switch scans the new selection',async()=>{
 const f=fixture();f.client.start();await idle(f);f.client.focus('node');await idle(f);f.bridge.selectionChanged();assert.equal(f.client.getState().confirmation,null);
 f.select(f.other);assert(f.client.getState().confirmation);assert.equal(f.client.replace(),false);
 f.client.decideSelection('stay');await idle(f);assert.deepEqual(f.page.selection,[f.frame]);assert.equal(f.client.getState().stale,false);
 f.select(f.other);f.client.decideSelection('switch');await idle(f);assert.equal(f.client.getState().rows.length,0);assert.equal(f.client.getState().stale,false);
});
test('Stay never overwrites a newer selection made while navigating back',async()=>{
 let release;const f=fixture({navigationWait:new Promise(resolve=>{release=resolve;})});f.client.start();await idle(f);
 const next={id:'next-page',type:'PAGE',selection:[],children:[]};f.nodes.set(next.id,next);f.api.currentPage=next;f.bridge.selectionChanged();f.client.decideSelection('stay');await tick();
 f.select(f.other);release();await idle(f);assert.deepEqual(f.page.selection,[f.other]);assert(f.client.getState().confirmation);assert.equal(f.client.getState().stale,true);
});
test('a change during preflight stops the write without invoking Undo',async()=>{
 let release;const f=fixture({executeWait:new Promise(resolve=>{release=resolve;})});f.client.start();await idle(f);f.client.replace();await tick();f.select(f.other);release();await idle(f);assert(!f.node.changed);assert.equal(f.undos(),0);
});
test('unknown targets, forged settings and wrong RPC revisions do not mutate or adopt UI receipts',async()=>{
 const f=fixture();f.client.start();await idle(f);f.client.choose('node','forged',{},{});await idle(f);assert(!f.node.changed);assert.match(f.client.getState().error,/отсутствует/);
 f.bridge.accept({type:'glassur-request',schemaVersion:SCHEMA,revision:999,requestId:'glassur-forged',operation:'replace',payload:{audit:{}}});await tick();assert(!f.node.changed);
});
test('client ignores late and foreign request results',()=>{
 const sent=[];const client=createGlassurClient({send:m=>sent.push(m)});client.setContext({channelId:'b2b',pickerLabel:'iOS'});client.start();const owned=sent.at(-1);
 client.accept({type:'glassur-event',schemaVersion:SCHEMA,revision:owned.revision,requestId:'glassur-foreign',event:{type:'scan-result',rows:[{id:'forged'}]}});
 assert.equal(client.getState().rows.length,0);client.setContext({channelId:'b2b',pickerLabel:'Desktop'});
 client.accept({type:'glassur-event',schemaVersion:SCHEMA,revision:owned.revision,requestId:owned.requestId,event:{type:'scan-result',rows:[{id:'old'}]}});assert.equal(client.getState().rows.length,0);
});

test('a failed registry load reports the failure without scanning with another map',async()=>{
 const f=fixture({registryFailure:true});f.client.start();await idle(f);assert.match(f.client.getState().error,/Не удалось загрузить карту замен Liquid Glass/);assert.equal(f.client.getState().rows.length,0);assert.equal(f.imports(),0);
});

test('missing Proxy migration blocks scan and never uses a bundled or previously accepted catalog',async()=>{
 const f=fixture({missingMigration:true});f.client.start();await idle(f);
 assert.match(f.client.getState().error,/Proxy/);assert.equal(f.client.getState().rows.length,0);assert.equal(f.executes(),0);
});

test('a later Proxy response without migration cannot reuse the previous successful catalog',async()=>{
 const options={},f=fixture(options);f.client.start();await idle(f);assert.equal(f.client.getState().rows.length,1);
 options.missingMigration=true;f.client.start();await idle(f);assert.match(f.client.getState().error,/Proxy/);assert.equal(f.client.getState().rows.length,0);assert.equal(f.executes(),0);
});

test('review handoff prepares only saved candidates using original roots, with no Proxy fetch or subtree scan',async()=>{
 const f=fixture({registryFailure:true});f.page.selection=[];
 const extra=Object.assign({},f.node,{id:'not-in-review',getMainComponentAsync:async()=>{assert.fail('Must not rescan the layout');}});f.frame.children.push(extra);
 assert.equal(f.client.openReview('accepted-review'),true);await idle(f);
 assert.equal(f.client.getState().status,'preview');assert.deepEqual(f.client.getState().rows.map(row=>row.id),['node']);assert.equal(f.imports(),0);
 f.client.replace();await idle(f);assert.equal(f.executes(),1);
});
test('stale review candidates and an unavailable review never silently turn into a new selection scan',async()=>{
 for(const options of [{reviewFailure:true},{}]){
  const f=fixture(options);if(!options.reviewFailure)f.changeIdentity();f.client.openReview('accepted-review');await idle(f);
  assert.equal(f.client.getState().status,'error');assert.equal(f.executes(),0);
 }
});

test('selection dialog closes immediately on Stay, then reopens with a visible error if restoration fails',async()=>{
 const f=fixture();f.client.start();await idle(f);f.select(f.other);const get=f.api.getNodeByIdAsync;
 f.api.getNodeByIdAsync=async id=>{if(id==='page')throw Error('Original page unavailable');return get(id);};
 f.client.decideSelection('stay');assert.equal(f.client.getState().confirmation,null);assert.equal(f.client.getState().selectionDecision,'stay');await idle(f);
 assert(f.client.getState().confirmation);assert.equal(f.client.getState().errorOperation,'selection-decision');assert.match(f.client.getState().error,/Original page/);assert.equal(f.client.getState().available,true);
 f.client.decideSelection('switch');await idle(f);assert.equal(f.client.getState().confirmation,null);assert.equal(f.client.getState().rows.length,0);assert.equal(f.client.getState().selectionDecision,null);
});
test('confirmation command cannot overwrite a selection changed before its native notification arrives',async()=>{
 const f=fixture();f.client.start();await idle(f);f.select(f.other);f.api.currentPage.selection=[f.node];f.client.decideSelection('stay');await idle(f);
 assert.deepEqual(f.api.currentPage.selection,[f.node]);assert(f.client.getState().confirmation);assert.match(f.client.getState().error,/снова изменилось/);
});
test('an old failed selection decision cannot restore its dialog after a context change',()=>{
 const sent=[],client=createGlassurClient({send:m=>sent.push(m)});client.setContext({channelId:'b2b',pickerLabel:'iOS'});
 client.accept({type:'glassur-event',schemaVersion:SCHEMA,revision:1,requestId:null,event:{type:'selection-confirmation',token:'old'}});client.decideSelection('stay');const job=sent.at(-1);client.setContext({channelId:'b2b',pickerLabel:'Android'});
 client.accept({type:'glassur-result',schemaVersion:SCHEMA,revision:job.revision,requestId:job.requestId,error:'late failure'});assert.equal(client.getState().confirmation,null);assert.equal(client.getState().selectionDecision,null);
});

test('failed Check-new-selection shows the scan error without restoring an expired confirmation token',async()=>{
 const options={},f=fixture(options);f.client.start();await idle(f);f.select(f.other);options.registryFailure=true;
 f.client.decideSelection('switch');assert.equal(f.client.getState().confirmation,null);await idle(f);
 assert.equal(f.client.getState().status,'error');assert.equal(f.client.getState().confirmation,null);assert.equal(f.client.getState().available,true);
 options.registryFailure=false;f.client.start();await idle(f);assert.equal(f.client.getState().status,'preview');
});

test('completed replacements never ask to discard the already finished plan on selection change',async()=>{
 const f=fixture();f.client.start();await idle(f);f.client.replace();await idle(f);assert.equal(f.client.getState().status,'done');
 const before=f.messages.filter(m=>m.event?.type==='selection-confirmation').length;f.select(f.other);await tick();assert.equal(f.client.getState().confirmation,null);assert.equal(f.messages.filter(m=>m.event?.type==='selection-confirmation').length,before);assert.equal(f.client.getState().status,'done');
});
test('a failed finished row has no pending operation to protect with a selection dialog',async()=>{
 const f=fixture({preflightFailure:true});f.client.start();await idle(f);f.client.replace();await idle(f);f.select(f.other);await tick();assert.equal(f.client.getState().confirmation,null);
});

test('scan progress counts matched components even when their branch skips descendants and resets for the next scan',async()=>{
 const f=fixture(),observed=[];for(let i=0;i<65;i++){const n=Object.assign({},f.node,{id:'extra-'+i});f.frame.children.push(n);f.nodes.set(n.id,n);}
 f.client.subscribe(()=>{const s=f.client.getState();if(s.status==='scanning')observed.push(s.progress&&Object.assign({},s.progress));});
 f.client.start();await idle(f);assert(observed.some(p=>p?.visited>0));assert.deepEqual(f.client.getState().progress,{visited:67});assert.equal(f.client.getState().rows.length,66);
 observed.length=0;f.client.start();await idle(f);assert.equal(observed[0],null);assert.deepEqual(f.client.getState().progress,{visited:67});
});

test('scan stays in data loading until Proxy rules arrive, then starts counting layers',async()=>{
 let release;const f=fixture({policyWait:new Promise(resolve=>{release=resolve;})});
 f.client.start();await tick();assert.equal(f.client.getState().status,'scanning');assert.equal(f.client.getState().progress,null);
 assert.equal(f.messages.some(m=>m.event?.type==='progress'),false);release();await idle(f);
 const updates=f.messages.filter(m=>m.event?.type==='progress').map(m=>m.event.visited);assert.equal(updates[0],0);assert(updates.at(-1)>0);
});

test('a newly busy Glassur start refreshes availability and explains refusal instead of staying silently active',()=>{
 let busy=false;const client=createGlassurClient({send(){},isBusy:()=>busy});client.setContext({channelId:'b2b',pickerLabel:'iOS'});assert.equal(client.getState().available,true);
 busy=true;assert.equal(client.start(),false);assert.equal(client.getState().available,false);assert.match(client.getState().error,/операции Apollo/);
});

test('cancelCheck invalidates a running read and ignores its late preview',async()=>{
 let release;const f=fixture({policyWait:new Promise(resolve=>{release=resolve;})});f.client.start();await tick();assert.equal(f.client.cancelCheck(),true);release();await idle(f);assert.equal(f.client.getState().status,'idle');assert.equal(f.client.getState().rows.length,0);
});


test('unavailable migration shows the safe Proxy reason before any target import or mutation',async()=>{
 for(const [reason,text] of [['not-configured',/не подключена/],['missing',/не найден/],['invalid',/повреждена/],['catalog-mismatch',/не соответствует/],['unavailable',/Не удалось прочитать/]]){
  const f=fixture({missingMigration:true,migrationAvailability:{status:'unavailable',reason}});f.client.start();await idle(f);
  assert.match(f.client.getState().error,text);assert.equal(f.imports(),0);assert.equal(f.mutations(),0);assert.equal(f.executes(),0);
 }
});
