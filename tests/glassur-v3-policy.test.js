'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {buildSync}=require('esbuild');
const code=buildSync({entryPoints:[path.join(__dirname,'../src/v3-audit/native-port.ts')],bundle:true,write:false,platform:'node',format:'cjs',supported:{'object-rest-spread':false}}).outputFiles[0].text;
const runtime={exports:{}};new Function('module','exports','require',code)(runtime,runtime.exports,require);
const {data}=require('./fixtures/v3-audit-compact-index.cjs');
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
function fixture(){
 let port,corrupt=false;const reads=[];
 const registry={schemaVersion:'apollo.legacy-components.v1',platform:'iOS',scope:require('./fixtures/liquid-glass-scope.json'),sourceIndexDataId:data.dataId,families:[{key:'a'.repeat(40),name:'Fixture',variantKeys:[],source:'catalog'}]};registry.registryId=hash(registry);
 port=runtime.exports.createV3NativePort({pluginVersion:'fixture',readRevision:()=>0,isUnavailable:()=>false,canMutate:()=>true,onBusy(){},onMutation(){},post(message){
  if(message.type!=='v3-audit-data-request')return;reads.push(message.operation);
  const result=message.operation==='compact-index'?{source:'proxy',text:JSON.stringify(data)}:Object.assign({},registry,corrupt?{registryId:'0'.repeat(64)}:{});
  queueMicrotask(()=>port.accept({type:'v3-audit-data-response',schemaVersion:message.schemaVersion,requestId:message.requestId,ownerRequestId:message.ownerRequestId,result}));
 }});return {port,registry,reads,tamper:()=>{corrupt=true;}};
}
test('Glassur reads the audit registry through the same validated registry transport without downloading the full Athena index',async()=>{
 const f=fixture();try{assert.deepEqual(await f.port.loadLiquidGlassPolicy(()=>{}),f.registry);await f.port.loadLiquidGlassPolicy(()=>{});assert.deepEqual(f.reads,['legacy-components','legacy-components']);}finally{f.port.close();}
});
test('Glassur rejects tampered policy and cancelled reads instead of accepting a second detector',async()=>{
 const f=fixture();try{f.tamper();await assert.rejects(f.port.loadLiquidGlassPolicy(()=>{}),/DATA_INVALID/);await assert.rejects(f.port.loadLiquidGlassPolicy(()=>{throw Error('cancelled');}),/cancelled/);}finally{f.port.close();}
});

test('cold Glassur rejects a malformed source index ID even with a matching registry hash',async()=>{
 const f=fixture();try{f.registry.sourceIndexDataId='not-a-hash';delete f.registry.registryId;f.registry.registryId=hash(f.registry);await assert.rejects(f.port.loadLiquidGlassPolicy(()=>{}),/DATA_INVALID/);}finally{f.port.close();}
});


test('old 23-family v1 is accepted by the audit transport but the replacement bridge cannot start or mutate',async()=>{
 const f=fixture();
 delete f.registry.scope;
 for(let i=1;i<23;i++)f.registry.families.push({key:i.toString(16).padStart(40,'0'),name:'Synthetic family '+i,variantKeys:[],source:'local-supplement'});
 delete f.registry.registryId;f.registry.registryId=hash(f.registry);
 try{
  const registry=await f.port.loadLiquidGlassPolicy(()=>{});assert.equal(registry.families.length,23);
  assert.equal(registry.scope,undefined);assert.equal(registry.migration,undefined);
  const {createGlassurBridge,SCHEMA}=require('../src/skills/glassur/native');
  const frame={id:'frame',type:'FRAME',children:[]},page={id:'page',selection:[frame]};frame.parent=page;
  let imports=0,mutations=0,finish;
  const result=new Promise(resolve=>{finish=resolve;});
  const bridge=createGlassurBridge({api:{currentPage:page,importComponentByKeyAsync(){imports++;}},readRegistry:()=>f.port.loadLiquidGlassPolicy(()=>{}),post:message=>{if(message.type==='glassur-result')finish(message);},onMutation:()=>mutations++});
  bridge.accept({type:'glassur-context',schemaVersion:SCHEMA,revision:1,context:{pickerLabel:'iOS',channelId:'b2b'}});
  bridge.accept({type:'glassur-request',schemaVersion:SCHEMA,revision:1,requestId:'glassur-legacy',operation:'scan',payload:{}});
  assert.match((await result).error,/карту Liquid Glass/);assert.equal(imports,0);assert.equal(mutations,0);
 }finally{f.port.close();}
});


test('cold migration crosses the real UI relay without an index and never guesses a Pages registry',async()=>{
 const {createV3UiClient}=require('../src/v3-audit/ui-client'),transport=require('../src/v3-audit/transport');
 const value=fixture();let port,ui,offline=false;const urls=[];
 const registry=value.registry;value.port.close();
 port=runtime.exports.createV3NativePort({pluginVersion:'fixture',readRevision:()=>0,isUnavailable:()=>false,canMutate:()=>true,onBusy(){},onMutation(){},post(message){
  if(message.type==='v3-audit-data-request'){assert.equal(transport.dataRequest(message),true);assert.equal(message.dataId,null);}
  ui.accept(message);
 }});
 ui=createV3UiClient({send:message=>port.accept(message),request:async url=>{urls.push(url);return offline?{ok:false,status:404}:{ok:true,json:async()=>registry};}});
 try{
  assert.deepEqual(await port.loadLiquidGlassPolicy(()=>{}),registry);assert.equal(urls.length,1);
  offline=true;await assert.rejects(port.loadLiquidGlassPolicy(()=>{}),/MIGRATION_UNAVAILABLE/);
  assert.equal(urls.length,2);assert(urls.every(url=>url==='http://localhost:3001/v1/audit-data/legacy-components'));
 }finally{ui.close();port.close();}
});
