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
 const f=fixture();try{assert.deepEqual(await f.port.loadLiquidGlassPolicy(()=>{}),f.registry);await f.port.loadLiquidGlassPolicy(()=>{});assert.deepEqual(f.reads,['liquid-glass-migration','liquid-glass-migration']);}finally{f.port.close();}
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


test('standalone Glassur uses Proxy or the explicitly selected Pages registry without reading an Athena index',async()=>{
 const {createV3UiClient}=require('../src/v3-audit/ui-client'),transport=require('../src/v3-audit/transport');
 const f=fixture(),base=f.registry;f.port.close();
 const catalog=structuredClone(require('./fixtures/glassur-catalog.json'));
 for(const family of catalog.targets)family.fileKey='SyntheticLibrary';
 const registry=Object.assign({},base,{scope:catalog.scope,migration:{schemaVersion:'apollo.liquid-glass-migration.v1',catalog}});
 delete registry.registryId;registry.registryId=hash(registry);
 const olderId='1'.repeat(64),olderRegistry=Object.assign({},base,{sourceIndexDataId:olderId});
 const pages={schemaVersion:'apollo.liquid-glass-pages.v1',migrationIndexDataId:data.dataId,registries:{[olderId]:olderRegistry,[data.dataId]:registry}};
 const proxyUrl='http://localhost:3001/v1/audit-data/legacy-components';
 const pagesUrl=require('../src/v3-audit/static-data.json').files['liquid-glass-registry.json'].url;
 let port,ui,proxy='current',snapshot=pages;const urls=[];
 port=runtime.exports.createV3NativePort({pluginVersion:'fixture',readRevision:()=>0,isUnavailable:()=>false,canMutate:()=>true,onBusy(){},onMutation(){},post(message){
  if(message.type==='v3-audit-data-request'){
   assert.equal(transport.dataRequest(message),true);
   assert.equal(message.operation,'liquid-glass-migration');
   assert.equal(Object.hasOwn(message,'dataId'),false);
  }
  ui.accept(message);
 }});
 ui=createV3UiClient({send:message=>port.accept(message),request:async (url,options)=>{
  urls.push(url);
  if(url===proxyUrl){
   if(proxy==='offline')throw Error('ECONNREFUSED');
   if(proxy==='invalid')return Response.json({error:'AUDIT_DATA_ASSET_MISMATCH'},{status:409});
   return Response.json(proxy==='old'?base:registry);
  }
  assert.equal(url,pagesUrl);
  assert.equal(options.credentials,'omit');
  assert.equal(options.redirect,'error');
  return new Response(Response.json(snapshot).body.pipeThrough(new CompressionStream('gzip')));
 }});
 async function read(mode){
  proxy=mode;urls.length=0;
  return port.loadLiquidGlassPolicy(()=>{});
 }
 try{
  assert.deepEqual(await read('current'),registry);
  assert.deepEqual(urls,[proxyUrl]);
  for(const mode of ['offline','old']){
   assert.deepEqual(await read(mode),Object.assign({},registry,{policySource:'repository'}));
   assert.deepEqual(urls,[proxyUrl,pagesUrl]);
  }
  await assert.rejects(read('invalid'),/AUDIT_DATA_ASSET_MISMATCH/);
  assert.deepEqual(urls,[proxyUrl]);
  snapshot=Object.assign({},pages,{migrationIndexDataId:undefined});
  await assert.rejects(read('offline'),/MIGRATION_UNAVAILABLE/);
  snapshot=Object.assign({},pages,{migrationIndexDataId:olderId,registries:{[olderId]:registry}});
  await assert.rejects(read('offline'),/DATA_INVALID/);
  snapshot=Object.assign({},pages,{registries:{[data.dataId]:Object.assign({},registry,{registryId:olderId})}});
  await assert.rejects(read('offline'),/DATA_INVALID/);
 }finally{ui.close();port.close();}
});
