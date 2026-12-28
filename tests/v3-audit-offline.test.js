'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createDesignCheckController } = require('../src/design-check/controller');
const { createCompatibilityClient } = require('../src/compatibility');
const { createV3UiClient } = require('../src/v3-audit/ui-client');
const { buildV3Groups } = require('../src/v3-audit/ui-model');
const { createComponentTimings } = require('../src/v3-audit/component-timings');
const { createRunTrace, readTrace } = require('../src/v3-audit/run-trace');

const source = require('esbuild').buildSync({ stdin: { contents: 'module.exports = Object.assign({},require("./src/v3-audit/native-port.ts"),require("./src/v3-audit/embedded-data.ts"),require("./src/v3-audit/services/auditTreeTraversal.ts"),require("./src/v3-audit/source-observation.ts"),require("./src/document-audit/reads.js"))', resolveDir: path.join(__dirname,'..') },
  bundle: true, write: false, platform: 'node', format: 'cjs', supported: { 'object-rest-spread': false } }).outputFiles[0].text;
const runtime = { exports: {} };
new Function('module','exports','require',source)(runtime,runtime.exports,require);
const { createV3NativePort, createOfflineAuditIndex, traverseAuditTree, setHostYieldTransport, completeHostYield, createV3SourceObservation } = runtime.exports;
const {data:embedded,legacyKey,targetKey}=require('./fixtures/v3-audit-compact-index.cjs');
const externalKey = '1234567890'.repeat(4);
const getFixtureIndex=()=>createOfflineAuditIndex(embedded.payload,embedded.dataId);
const compactPath='/v1/audit-data/compact-index';
const repositoryPath=new URL(require('../src/v3-audit/static-data.json').files['athena-audit.json'].url).pathname;
const legacyComponentsPath='/v1/audit-data/legacy-components';
const pagesRegistryPath=new URL(require('../src/v3-audit/static-data.json').files['liquid-glass-registry.json'].url).pathname;

function dataReadClock(t){
 const set=global.setTimeout,clear=global.clearTimeout,dateNow=Date.now,timers=new Map();let now=0;
 Date.now=()=>now;
 global.setTimeout=(fn,ms,...args)=>{if(ms!==45000)return set(fn,ms,...args);const id={};timers.set(id,{at:now+ms,fn});return id;};
 global.clearTimeout=id=>{if(!timers.delete(id))clear(id);};
 t.after(()=>{global.setTimeout=set;global.clearTimeout=clear;Date.now=dateNow;});
 return async ms=>{now+=ms;for(const[id,timer]of timers)if(timer.at<=now){timers.delete(id);timer.fn();}await new Promise(resolve=>setImmediate(resolve));};
}

test('slow repository transfer keeps the audit alive only while new bytes arrive',async t=>{
 const advance=dataReadClock(t),bytes=new TextEncoder().encode(JSON.stringify(embedded));let stream;
 const h=fixture(t,{delivery:()=>new Response(new ReadableStream({start(controller){stream=controller;}}))});
 const work=h.run();await until(()=>!!stream);
 const a=Math.floor(bytes.length/3),b=2*a;
 stream.enqueue(bytes.slice(0,a));await advance(0);
 await advance(30000);stream.enqueue(bytes.slice(a,b));await advance(0);
 await advance(30000);assert(h.ui.busy());assert(h.progress.some(text=>text.includes('athena-audit.json')));
 stream.enqueue(bytes.slice(b));stream.close();
 const result=await work;
 assert.equal(result.hasAcceptedResult,true);assert.equal(result.dataId,embedded.dataId);
 assert.equal(result.originalPayload.athenaIndex.source,'proxy');assert.deepEqual(h.calls,[compactPath]);
 assert.equal(h.posts.some(message=>message.type==='v3-audit-data-cancel'),false);
});

test('stalled transfer still expires; foreign, duplicate and malformed progress cannot extend it',async t=>{
 const advance=dataReadClock(t);let stream,cancelled=false;
 const h=fixture(t,{delivery:()=>new Response(new ReadableStream({start(controller){stream=controller;},cancel(){cancelled=true;}}))});
 const work=h.run();await until(()=>!!stream);stream.enqueue(new Uint8Array([123]));await advance(0);
 const request=h.posts.find(message=>message.type==='v3-audit-data-request');await advance(30000);
 const progress={type:'v3-audit-data-progress',schemaVersion:request.schemaVersion,requestId:request.requestId,ownerRequestId:request.ownerRequestId,receivedBytes:1};
 for(const value of [progress,{...progress,requestId:'foreign',receivedBytes:2},{...progress,ownerRequestId:'foreign',receivedBytes:2},{...progress,receivedBytes:2,raw:'forged'},{...progress,receivedBytes:33554433}])h.send(value);
 await advance(15001);const result=await work;
 assert.equal(result.lastAttempt.error,'AUDIT_DATA_READ_TIMEOUT');assert.equal(result.hasAcceptedResult,false);assert(cancelled);
});

test('streaming compact index keeps the existing byte bound and cancels an oversized body',async t=>{
 let cancelled=false;
 const h=fixture(t,{delivery:()=>new Response(new ReadableStream({
  start(controller){controller.enqueue(new Uint8Array(32*1024*1024+1));},cancel(){cancelled=true;}
 }),{headers:{'content-length':'1'}})});
 const result=await h.run();assert.equal(result.lastAttempt.error,'AUDIT_ATHENA_INDEX_INVALID');assert.equal(result.hasAcceptedResult,false);assert(cancelled);assert.equal(h.swaps(),0);
});

async function until(fn) {
  for (let i=0;i<400;i++) {
    if(fn())return;
    await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.fail('Timed out waiting for audit fixture');
}

function fixture(t,{key=legacyKey,index=getFixtureIndex,breakProperties=false,built=false,serialized=false,delivery,hashReply}={}) {
  const calls=[], posts=[], imports=[], progress=[], pending=new Map();
  const page={id:'1:1',type:'PAGE',name:'Example',parent:null,children:[],explicitVariableModes:{},
    get visible(){throw TypeError('no such property visible on PAGE node');}};
  const main=(id,key)=>{
    const family=embedded.payload.components.rows[key]?.componentKey;
    return {id,key,remote:true,type:'COMPONENT',name:'Example',children:[],opacity:1,
      parent:family?{id:family,key:family,type:'COMPONENT_SET'}:null,variantProperties:family?{Size:'40'}:null};
  };
  let current=main('2:1',key), focused=null, revision=1, swaps=0;
  const target=main('2:2',targetKey);
  const instance={id:'1:2',type:'INSTANCE',visible:true,parent:page,children:[],overrides:[],name:'Example',opacity:0.6,
    variantProperties:{},componentProperties:{'Label#1':{type:'TEXT',value:'Example label'}},
    getMainComponentAsync:async()=>current,
    swapComponent(node){swaps++;current=node;this.componentProperties={'Label#2':{type:'TEXT',value:'Default label'}};},
    setProperties(values){if(!breakProperties)for(const [name,value] of Object.entries(values))this.componentProperties[name].value=value;},
  };
  page.children=[instance];page.selection=[instance];
  let undo;
  const figma={fileKey:'example',currentPage:page,currentUser:null,root:{name:'Example'},editorType:'figma',mixed:Symbol('mixed'),
    commitUndo(){undo={main:current,properties:structuredClone(instance.componentProperties)};},
    triggerUndo(){current=undo.main;instance.componentProperties=undo.properties;},

    getNodeByIdAsync:async id=>page.children.find(node=>node.id===id)||null,
    importComponentByKeyAsync:async key=>{imports.push(key);return pending.get(key)|| (key===targetKey?target:current);},
    viewport:{scrollAndZoomIntoView(nodes){focused=nodes;}},variables:{getVariableCollectionByIdAsync:async()=>null},
  };
  const request=async (url,options)=>{
    const pathname=new URL(url).pathname;
    calls.push(pathname);
    if(delivery){
      const response=await delivery(pathname,options);
      if([repositoryPath,pagesRegistryPath].includes(pathname)&&response?.ok&&response.body)return new Response(response.body.pipeThrough(new CompressionStream('gzip')),{status:response.status,headers:{'content-type':'application/gzip'}});
      return response;
    }
    throw Error('ECONNREFUSED');
  };
  const compatibility=createCompatibilityClient({request,endpoint:'http://localhost:3001/health'});
  const controller=createDesignCheckController({auditEngine:'v3',settingCapabilities:{shellAuditEnabled:true},beforeOperation:compatibility.ensure,
    beforeAudit:kind=>kind==='texts'?compatibility.ensure():undefined,onAudit:input=>ui.start(input),onStopAudit:()=>ui.stop()});
  let deliver,close,observeChange,preload,glassur;
  const hashRequests=new Set();
  const ui=createV3UiClient({request,send:message=>deliver(hashReply&&hashRequests.has(message.requestId)?hashReply(message):message),onChange:value=>{
    if(value.progress!==progress.at(-1))progress.push(value.progress);
    controller.setV3AuditState(value);
  }});
  const post=message=>{posts.push(message);if(message.operation==='sha256')hashRequests.add(message.requestId);ui.accept(message);};
  if(built){
    const listeners=new Map();
    page.on=()=>{};page.off=()=>{};
    figma.on=(name,handler)=>listeners.set(name,handler);
    figma.off=name=>listeners.delete(name);
    figma.clientStorage={};
    figma.showUI=(_,options)=>assert.equal(options.width,800);
    figma.ui={postMessage(message){
      if(message.type==='audit-host-yield')setTimeout(()=>deliver({type:'audit-host-yield-done',ticket:message.ticket}),0);
      post(message);
    }};
    const code=fs.readFileSync(path.join(__dirname,'../dist/code.js'),'utf8');
    vm.runInNewContext(code,{figma,__html__:'',TextEncoder,setTimeout,clearTimeout});
    deliver=message=>figma.ui.onmessage(message);
    if(serialized){
      let queue=Promise.resolve();
      deliver=message=>{const task=queue.then(()=>figma.ui.onmessage(message));queue=task.catch(()=>{});return task;};
    }
    preload=()=>deliver({type:'ready'});
    close=()=>listeners.get('close')?.();
  }else{
    globalThis.figma=figma;
    const native=createV3NativePort({offlineIndex:delivery?undefined:index,useCompactIndex:!!delivery,post,readRevision:()=>revision,pluginVersion:'fixture',
      isUnavailable:()=>false,canMutate:()=>true,onBusy(){},onMutation(){revision++;native.invalidate();}});
    deliver=message=>native.accept(message);
    observeChange=event=>native.observeChange(event);
    preload=()=>native.preloadIndex();glassur=()=>native.loadLiquidGlassPolicy(()=>{});
    close=()=>{native.close();delete globalThis.figma;};
  }
  controller.setAuditReady(true);
  t.after(()=>{ui.close();close();controller.destroy();});
  async function run(){assert.equal(await controller.startAudit(),true);await until(()=>!ui.busy());return ui.snapshot();}
  return {ui,controller,calls,posts,imports,progress,instance,page,run,pending,figma,observeChange,preload,glassur,send:deliver,focused:()=>focused,swaps:()=>swaps};
}

for(const built of [false,true])test('Athena preload '+(built?'working bundle starts on ready':'fixture shares startup work')+' and Stop does not cancel shared preparation',async t=>{
  let acceptIndex;
  const h=fixture(t,{built,delivery:pathname=>{
    if(pathname===legacyComponentsPath)return Response.json(startupRegistry());
    assert.equal(pathname,compactPath);
    return new Promise(resolve=>{acceptIndex=resolve;});
  }});
  h.preload();
  await until(()=>!!acceptIndex);
  assert.equal(h.ui.busy(),false);
  assert.equal(h.posts.some(message=>message.type==='v3-audit-progress'),false);
  assert.equal(h.posts.find(message=>message.type==='v3-audit-data-request').ownerRequestId,'athena-preload');
  h.preload();
  assert(await h.controller.startAudit());
  await until(()=>h.progress.includes('Подключаем данные проверки…'));
  assert(h.ui.stop());
  await until(()=>!h.ui.busy());
  assert.equal(h.ui.snapshot().lastAttempt.cancelled,true);
  assert.equal(h.posts.some(message=>message.type==='v3-audit-data-cancel'),false);
  assert.deepEqual(h.calls,[compactPath]);
  assert(await h.controller.startAudit());
  acceptIndex(Response.json(embedded));
  await until(()=>!h.ui.busy());
  const accepted=h.ui.snapshot();
  assert.equal(accepted.originalPayload.athenaIndex.source,'proxy');
  assert.equal(accepted.dataId,embedded.dataId);
  assert.deepEqual(h.calls,[compactPath,legacyComponentsPath]);
  assert.equal(h.posts.filter(message=>message.type==='v3-audit-result').length,1);
  assert.equal((await h.run()).hasAcceptedResult,true);
  assert.deepEqual(h.calls,[compactPath,legacyComponentsPath]);
});

test('Athena preload fixture keeps the existing repository fallback',async t=>{
 const h=fixture(t,{delivery:pathname=>{
  if(pathname===legacyComponentsPath)return Response.json(startupRegistry());
  if(pathname===compactPath)return new Response(null,{status:404});
  assert.equal(pathname,repositoryPath);
  return Response.json(embedded);
 }});
 h.preload();
 const result=await h.run();
 assert.equal(result.originalPayload.athenaIndex.source,'repository');
 assert.deepEqual(h.calls,[compactPath,repositoryPath,legacyComponentsPath]);
});

test('Athena preload fixture retries failed preparation through the normal audit reader',async t=>{
 let finishWarm;
 const h=fixture(t,{delivery:pathname=>{
  assert.equal(pathname,compactPath);
  if(!finishWarm)return new Promise(resolve=>{finishWarm=resolve;});
  return Response.json(embedded);
 }});
 h.preload();
 assert(await h.controller.startAudit());
 await until(()=>h.progress.includes('Подключаем данные проверки…'));
 finishWarm(Response.json({...embedded,dataId:'f'.repeat(64)}));
 await until(()=>!h.ui.busy());
 const result=h.ui.snapshot();
 assert.equal(result.dataId,embedded.dataId);
 assert.deepEqual(h.calls,[compactPath,compactPath]);
 assert(result.trace.sessions.at(-1).native.events.some(event=>event.event==='data-preload-retry'));
});

test('normal button reaches the real native report with Proxy unavailable and retains focus',async t=>{
  const h=fixture(t);
  const result=await h.run();
  assert(result.hasAcceptedResult,result.lastAttempt?.error);
  assert.equal(result.dataId,embedded.dataId);
  assert.deepEqual(h.calls,[]);
  assert(!h.posts.some(message=>message.type==='v3-audit-data-request'));
  const finding=result.originalPayload.visibleViews.themization[0];
  assert.equal(finding.recommendation,'[D] Button');
  assert.equal(finding.replacementComponentKey,targetKey);
  let focusReads=0;
  const lookup=h.figma.getNodeByIdAsync;
  h.figma.getNodeByIdAsync=async id=>{focusReads++;return lookup(id);};
  const focusPromise=h.ui.focus(result.runId,finding.focusActionId);
  assert.equal(h.ui.busy(),false);
  assert(await focusPromise);
  assert.equal(focusReads,0);
  assert.deepEqual(h.focused(),[h.instance]);
  assert.deepEqual(h.calls,[]);
  assert.equal(await h.controller.startAudit('texts'),false);
  assert.deepEqual(h.calls,['/health']);
});

test('capture skips hidden descendants and overlaps distinct visible instance reads',async t=>{
  const h=fixture(t);
  const root={id:'1:3',type:'FRAME',name:'Root',visible:true,parent:h.page,children:[]};
  let calls=0,inFlight=0,peak=0;
  const instances=Array.from({length:12},(_,index)=>Object.assign({},h.instance,{
   id:'visible:'+index,parent:root,async getMainComponentAsync(){
    calls++;peak=Math.max(peak,++inFlight);
    await new Promise(resolve=>setTimeout(resolve,2));
    inFlight--;return h.instance.getMainComponentAsync();
   },
  }));
  const hidden={id:'hidden',type:'FRAME',visible:false,parent:root,
   get children(){assert.fail('hidden branch was read');}};
  root.children=[hidden,...instances];h.page.children=[root];h.page.selection=[root];
  const result=await h.run();
  assert(result.hasAcceptedResult,result.lastAttempt?.error);
  assert.equal(calls,12);
  assert.equal(h.imports.length,1);
  assert(peak>1&&peak<=8);
  assert.equal(result.trace.sessions[0].native.componentTimings.calls.figmaGetMainComponentAsync.count,12);
});

test('Design ignores Core Helpers styles, not other bindings on the same shape or a matching label',async t=>{
  const payload=structuredClone(embedded.payload);
  const keys={fill:'1'.repeat(40),stroke:'2'.repeat(40),other:'3'.repeat(40),range:'4'.repeat(40)};
  for(const [field,library,status] of [
    ['fill','❌ Web :: Core Helpers','deprecated'],
    ['stroke','Web :: Core Helpers','scheduled'],
    ['other','Web :: Core Helpers Extra','deprecated'],
    ['range',undefined,'deprecated'],
  ]){
    const key=keys[field];
    payload.resources.styles[key]={status,closed:false};
    payload.styleCatalogs.push({meta:{library,fileName:library||'styles/❌ Web _ Core Helpers.json'},styles:[{key,type:'paint',group:'💊Placeholder',name:'Solid/1'}]});
  }
  const h=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)});
  h.figma.getStyleByIdAsync=async id=>({key:keys[id],name:'💊Placeholder/Solid/1'});
  const paint=[{type:'SOLID',color:{r:1,g:0,b:0}}];
  const shape={id:'shape',name:'Shape',type:'RECTANGLE',parent:h.page,visible:true,fills:paint,strokes:paint,
    fillStyleId:'fill',strokeStyleId:'stroke'};
  const mixed=Object.assign({},shape,{id:'mixed',strokeStyleId:'other'});
  const alias={type:'VARIABLE_ALIAS',id:'VariableID:'+'7'.repeat(40)+'/1:1'};
  mixed.fills=[Object.assign({},paint[0],{boundVariables:{color:alias}})];
  const text={id:'text',name:'Title',type:'TEXT',parent:h.page,visible:true,characters:'A',
    getStyledTextSegments:()=>[{start:0,end:1,fillStyleId:'S:'+keys.range+',',fills:paint}]};
  h.page.selection=h.page.children=[shape,mixed,text];
  const result=await h.run();
  assert(result.hasAcceptedResult,result.lastAttempt?.error);
  const views=result.originalPayload.visibleViews;
  assert.deepEqual(views.deprecatedStyles.map(item=>[item.id,item.reason,item.styleKey]),[['mixed','stroke',keys.other]]);
  assert.equal(views.customStyles.length,0);
  assert.deepEqual(h.imports,[]);
});

test('Design skips Core Helpers aliases and gradient stops without hiding unrelated findings',async t=>{
  const payload=structuredClone(embedded.payload);
  const helper='4'.repeat(40),other='5'.repeat(40);
  for(const [key,library] of [[helper,'❌ Web :: Core Helpers'],[other,'Web :: Core']]){
    payload.resources.tokens[key]={status:'deprecated',closed:false};
    payload.tokenCatalogs.push({meta:{library},collections:[{name:'Example',variables:[{key,name:'Color',resolvedType:'COLOR'}]}]});
  }
  const h=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)});
  const binding=key=>({color:{type:'VARIABLE_ALIAS',id:'VariableID:'+key+'/1:1'}});
  const stop=(key,position)=>({position,color:{r:1,g:0,b:0,a:1},boundVariables:binding(key)});
  const shape={id:'shape',name:'Shape',type:'RECTANGLE',parent:h.page,visible:true,
    fills:[{type:'SOLID',color:{r:1,g:0,b:0},boundVariables:binding(helper)}],
    strokes:[{type:'GRADIENT_LINEAR',gradientStops:[stop(helper,0),stop(other,1)]}]};
  h.page.selection=h.page.children=[shape];
  const result=await h.run();
  assert(result.hasAcceptedResult,result.lastAttempt?.error);
  const views=result.originalPayload.visibleViews;
  assert.deepEqual(views.deprecatedStyles.map(item=>[item.styleKey,item.gradientStop?.stopIndex]),[[other,1]]);
  assert.equal(views.customStyles.length,0);
});

test('Design always skips Core Helpers subtrees and keeps Corp Helpers technical',async t=>{
  const payload=structuredClone(embedded.payload),rows=payload.components.rows;
  const family=rows[legacyKey].componentKey;
  rows[family].library='Web :: Core Helpers';
  rows[rows[targetKey].componentKey].library='Web :: Corp Helpers';
  const h=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)});
  const frame={id:'frame',type:'FRAME',name:'Screen',visible:true,parent:h.page,children:[]};
  const helper=h.instance;
  helper.parent=frame;
  const inside={id:'inside',type:'TEXT',name:'Inside',characters:'Inside',parent:helper,visible:true};
  let reads=0;
  Object.defineProperty(helper,'children',{get(){reads++;return [inside];}});
  const detached={id:'detached',type:'FRAME',name:'Detached',visible:true,parent:frame,
    detachedInfo:{type:'library',componentKey:family},get children(){reads++;return [];}};
  const sibling={id:'sibling',type:'INSTANCE',name:'Web :: Core Helpers',visible:true,parent:frame,children:[],
    componentProperties:{},variantProperties:{},
    getMainComponentAsync:async()=>({id:'other',type:'COMPONENT',name:'Example',key:targetKey,remote:true,parent:null,children:[]})};
  frame.children=[helper,detached,sibling];
  h.page.selection=h.page.children=[frame];
  h.figma.getNodeByIdAsync=async id=>[frame,inside].find(node=>node.id===id)||null;
  for(const enabled of [false,true]){
    if(enabled)assert.equal(h.controller.updateSetting('shellAuditEnabled',true),true);
    const result=await h.run();
    assert(result.hasAcceptedResult,result.lastAttempt?.error);
    const views=result.originalPayload.visibleViews;
    assert.deepEqual(views.relevance.technical.map(item=>item.id),['sibling']);
    assert.equal(views.detached.length,0);
    assert.deepEqual(result.originalPayload.textReport.facts.texts,[]);
    assert.equal(reads,0);
  }
  h.page.selection=[inside];
  const excluded=await h.run();
  assert.equal(excluded.lastAttempt.error,'AUDIT_CORE_HELPERS_SCOPE_EXCLUDED');
  assert.match(excluded.error,/Web :: Core Helpers/);
  assert.equal(reads,0);
});

test('Design skips confirmed shared variants and detaches before reading children, including the page fallback',async t=>{
  const sideMenu='379ded7ba661ce24eaedeb43cf38f117fd89be96';
  const variant='3fd50fe48ed8ce51ff236a54525ed6ec90b073c9';
  const unrelated='f'.repeat(40);
  const parent={type:'component',name:'[D] SideMenu',library:'Example',status:'active',role:'main',platforms:['Desktop'],sources:[]};
  const rows=Object.assign({},embedded.payload.components.rows,{
    [sideMenu]:parent,[variant]:{type:'variant',name:'Edit Mode=False',componentKey:sideMenu},[unrelated]:parent,
  });
  const index=createOfflineAuditIndex(Object.assign({},embedded.payload,{components:{rows}}),embedded.dataId);
  const h=fixture(t,{index:()=>index});
  const reads={instanceChildren:0,detachChildren:0,characters:0,styles:0,tokens:0,selectedIdentity:0,modes:0};
  const text=(id,parent)=>({id,type:'TEXT',name:id,visible:true,parent,
    get characters(){reads.characters++;return id;},
    get fills(){reads.styles++;return [];},
    get boundVariables(){reads.tokens++;return {};},
    get resolvedVariableModes(){reads.modes++;return {};},
  });
  const container={id:'container',type:'FRAME',name:'Screen',visible:true,parent:h.page,children:[]};
  const shell={id:'shared-instance',type:'INSTANCE',name:'Custom name',visible:true,parent:container,
    componentProperties:{},variantProperties:{},
    getMainComponentAsync:async()=>({id:'shared-main',key:variant,type:'COMPONENT',name:'Edit Mode=False',remote:true,parent:null,children:[]}),
    get children(){reads.instanceChildren++;return [child,selected];},
  };
  const child=text('inside instance',shell);
  const selected={id:'selected-inside',type:'INSTANCE',name:'inside',visible:true,parent:shell,children:[],
    componentProperties:{},variantProperties:{},
    async getMainComponentAsync(){reads.selectedIdentity++;return null;},
  };
  const detach={id:'shared-detached',type:'FRAME',name:'Renamed detach',visible:true,parent:container,
    detachedInfo:{type:'library',componentKey:variant},
    get children(){reads.detachChildren++;return [detachedText];},
  };
  const detachedText=text('inside detach',detach);
  const sibling={id:'unrelated',type:'INSTANCE',name:'[D] SideMenu',visible:true,parent:container,children:[],
    componentProperties:{},variantProperties:{},
    getMainComponentAsync:async()=>({id:'unrelated-main',key:unrelated,type:'COMPONENT',name:'[D] SideMenu',remote:true,parent:null,children:[]}),
  };
  sibling.children=[{id:'outside',type:'TEXT',name:'Outside',characters:'Outside',visible:true,parent:sibling}];
  const unconfirmed={id:'unknown-detach',type:'FRAME',name:'[D] SideMenu',visible:true,parent:container,children:[],
    detachedInfo:{type:'library',componentKey:'missing-key'}};
  unconfirmed.children=[{id:'unconfirmed-text',type:'TEXT',name:'Unconfirmed',characters:'Unconfirmed',visible:true,parent:unconfirmed}];
  container.children=[shell,detach,sibling,unconfirmed];
  h.page.children=[container];
  h.page.selection=h.page.children;
  h.figma.getNodeByIdAsync=async id=>[container,selected,sibling].find(node=>node.id===id)||null;
  assert.equal(h.controller.getState().settings.shellAuditEnabled,false);
  const skipped=await h.run();
  assert(skipped.hasAcceptedResult,skipped.lastAttempt?.error);
  assert.deepEqual(skipped.originalPayload.textReport.facts.texts.map(fact=>fact.text),['Outside','Unconfirmed']);
  assert.deepEqual(Object.values(reads),[0,0,0,0,0,0,0]);

  h.page.selection=[selected];
  const excluded=await h.run();
  assert.equal(excluded.lastAttempt.error,'AUDIT_SHARED_SCOPE_EXCLUDED');
  assert.match(excluded.error,/Вся выделенная область относится к шареду/);
  assert.deepEqual(Object.values(reads),[0,0,0,0,0,0,0]);

  h.page.selection=[selected,sibling];
  const mixed=await h.run();
  assert.equal(mixed.lastAttempt.error,null);
  assert.deepEqual(mixed.originalPayload.textReport.facts.texts.map(fact=>fact.text),['Outside']);
  assert.deepEqual(Object.values(reads),[0,0,0,0,0,0,0]);

  assert.equal(h.controller.updateSetting('shellAuditEnabled',true),true);
  h.page.selection=[container];
  const full=await h.run();
  assert.equal(full.lastAttempt.error,null);
  assert.deepEqual(full.originalPayload.textReport.facts.texts.map(fact=>fact.text),
    ['inside instance','inside detach','Outside','Unconfirmed']);
  assert(Object.values(reads).every(count=>count>0));
});

test('offline Design shows findings from one capture and still checks live identity before changing a component',async t=>{
  const h=fixture(t);
  h.instance.children=['First','Second'].map((characters,index)=>({
    id:'text:'+index,type:'TEXT',name:characters,characters,visible:true,parent:h.instance,
  }));
  const getMain=h.instance.getMainComponentAsync;
  let reads=0,mainChanged=false;
  h.instance.getMainComponentAsync=async()=>{
    reads++;
    const main=await getMain();
    return mainChanged?Object.assign({},main,{id:'changed-main'}):main;
  };
  const result=await h.run();
  assert(result.hasAcceptedResult,result.lastAttempt?.error);
  assert.equal(reads,1);
  const timings=result.trace.sessions.find(session=>session.requestId===result.runId).native.componentTimings;
  assert.equal(timings.finished,true);
  assert.equal(timings.calls.classifyComponent.count,1);
  assert.equal(timings.calls.treeVisit.completed,3);
  assert.equal(timings.calls.visitNodeRegistration.completed,3);
  assert.equal(timings.calls.visitComponentGrouping.completed,1);
  assert.equal(timings.calls.componentProgress.completed,1);
  assert.equal(timings.calls.customStyles.count,3);
  assert.equal(timings.calls.deprecatedStyles.count,3);
  assert.equal(timings.calls.figmaImportComponentByKeyAsync.completed,1);
  assert.equal(timings.calls.figmaGetMainComponentAsync.count,1);
  assert.deepEqual(result.originalPayload.textReport.facts.texts.map(fact=>[fact.text,fact.owner.componentKey]),[
    ['First',legacyKey],['Second',legacyKey],
  ]);
  const finding=result.originalPayload.visibleViews.themization[0];
  assert.equal(finding.replacementComponentKey,targetKey);
  mainChanged=true;
  assert.equal(await h.ui.action(finding.actions.find(action=>action.label==='Заменить').id),false);
  assert.equal(reads,2);
  assert.equal(h.swaps(),0);
  assert.equal(h.posts.find(message=>message.type==='v3-audit-operation-error').sourceChange.reason,'main-component-changed');
  h.instance.opacity=0.9;
  h.observeChange({nodeChanges:[{type:'PROPERTY_CHANGE',id:h.instance.id,properties:['opacity']}]});
  await until(()=>h.ui.getState().staleActionIds.includes(finding.actions[0].id));
  assert.equal(h.ui.getState().stale,false);
  assert.deepEqual(h.ui.snapshot().originalPayload,result.originalPayload);
});

async function captureWhileReadingLibrary(h,notify){
  let release;
  h.pending.set(legacyKey,new Promise(resolve=>{release=resolve;}));
  const run=h.run();
  await until(()=>h.imports.includes(legacyKey));
  notify();
  release(await h.instance.getMainComponentAsync());
  return run;
}

test('offline Design publishes a partial report when queued geometry reveals changed variable modes',async t=>{
  const h=fixture(t);
  Object.assign(h.instance,{y:20,relativeTransform:[[1,0,0],[0,1,20]],resolvedVariableModes:{theme:'before'}});
  const sibling=Object.assign({},h.instance,{id:'1:3',name:'Other',resolvedVariableModes:{theme:'before'}});
  h.page.children.push(sibling);h.page.selection=[h.instance,sibling];
  const result=await captureWhileReadingLibrary(h,()=>{
    h.observeChange({nodeChanges:[{type:'PROPERTY_CHANGE',node:h.instance,id:h.instance.id,properties:['y','relativeTransform']}]});
    h.instance.resolvedVariableModes={theme:'after'};
  });
  assert(result.hasAcceptedResult,result.lastAttempt.error);
  assert.equal(result.lastAttempt.error,null);
  assert.deepEqual(result.sourceChange,{reason:'observed-facts-changed',stage:'capture',nodeId:h.instance.id,fields:['resolvedVariableModes']});
  const findings=result.originalPayload.visibleViews.themization;
  const changed=findings.find(item=>item.nodeId===h.instance.id),unchanged=findings.find(item=>item.nodeId===sibling.id);
  assert.deepEqual(result.staleActionIds,[changed.actions[0].id]);
  assert(!result.staleActionIds.includes(unchanged.actions[0].id));
  assert(result.originalPayload.mutationAvailable);
  assert(buildV3Groups(result.originalPayload).coverageDetails.some(item=>item.id==='capture-source'));
  assert.equal(await h.ui.action(changed.actions[0].id),false);
  assert.equal(h.swaps(),0);
  assert.equal(await h.ui.focus(result.runId,changed.focusActionId),true);
  assert.equal(h.focused()[0],h.instance);
  const native=result.trace.sessions[0].native;
  assert(native.events.some(event=>event.event==='notification-result'&&event.outcome==='queued'));
  assert(native.events.some(event=>event.event==='capture-coverage'&&event.outcome==='partial'));
  assert.equal(native.firstFailure,null);
  assert.equal(await h.ui.action(unchanged.actions[0].id),true);
  assert.equal(h.swaps(),1);
  await until(()=>!h.ui.busy());
});

test('offline Design publishes unchanged queued events with full coverage',async t=>{
  const h=fixture(t);
  const result=await captureWhileReadingLibrary(h,()=>{
    h.observeChange({nodeChanges:[{type:'PROPERTY_CHANGE',id:h.instance.id,properties:['opacity']}]});
  });
  assert(result.hasAcceptedResult,result.lastAttempt.error);
  assert.equal(result.sourceChange,null);
  assert(!result.originalPayload.offlineCoverage.gaps.includes('capture-source-changed'));
  assert(result.originalPayload.mutationAvailable);
});

test('offline Design retains findings and refuses native writes when a queued event is ambiguous',async t=>{
  const h=fixture(t);
  const result=await captureWhileReadingLibrary(h,()=>{
    h.observeChange({nodeChanges:[{type:'DELETE',id:'unobserved-removed-node'}]});
  });
  assert(result.hasAcceptedResult,result.lastAttempt.error);
  assert.equal(result.sourceChange.reason,'topology-notification');
  assert(result.originalPayload.offlineCoverage.gaps.includes('capture-source-changed'));
  assert.equal(result.originalPayload.mutationAvailable,false);
  const finding=result.originalPayload.visibleViews.themization[0];
  assert.equal(await h.ui.operate('v3-audit-action',result.runId,{actionId:finding.actions[0].id}),false);
  assert.equal(h.posts.find(message=>message.type==='v3-audit-operation-error').code,'AUDIT_ACTION_SOURCE_CHANGED');
  assert.equal(h.swaps(),0);
});

test('offline Design retains findings if the live session for applying them is unavailable',async t=>{
  const h=fixture(t);
  Object.defineProperty(h.page,'explicitVariableModes',{get(){
    if(h.posts.some(message=>message.progress?.stage==='texts'))throw Error('native value unavailable');
    return {};
  }});
  const result=await h.run();
  assert(result.hasAcceptedResult,result.lastAttempt.error);
  assert(result.originalPayload.visibleViews.themization.length>0);
  assert(result.originalPayload.offlineCoverage.gaps.includes('capture-session-unavailable'));
  assert.equal(result.originalPayload.mutationAvailable,false);
  assert.equal(result.trace.sessions[0].native.firstFailure.code,'AUDIT_SESSION_UNAVAILABLE');
});

test('offline Design resolves nested source IDs concurrently, retaining first occurrence order and fallback',async t=>{
  const h=fixture(t),ownerOrder=[];
  h.instance.children=['I1:2;50:0;50:1','I1:3;50:2','I1:4;50:1;50:3'].map(id=>
    Object.assign({},h.instance,{id,parent:h.instance,children:[]}));
  const makeSource=(id,name)=>{
    const parent={id:name,name,type:'COMPONENT',key:name,remote:false,visible:true,parent:h.page,
      get children(){ownerOrder.push(name);return[];}};
    return{id,type:'RECTANGLE',name:id,parent,visible:true};
  };
  const first=makeSource('50:1','first'),second=makeSource('50:2','second');
  const pending=new Map(),lookups=[],getNode=h.figma.getNodeByIdAsync;
  h.figma.getNodeByIdAsync=id=>{
    if(!id.startsWith('50:'))return getNode(id);
    lookups.push(id);
    if(id==='50:0')return Promise.resolve(null);
    return new Promise(resolve=>pending.set(id,resolve));
  };
  const run=h.run();
  await until(()=>pending.has('50:1')&&pending.has('50:2'));
  pending.get('50:2')(second);pending.get('50:1')(first);
  const result=await run;
  assert(result.hasAcceptedResult,result.lastAttempt.error);
  assert.deepEqual(lookups.slice().sort(),['50:0','50:1','50:2']);
  assert.deepEqual(Array.from(new Set(ownerOrder)),['first','second']);
});

test('Stop abandons a bounded batch of nested source lookups and late replies do not schedule more',async t=>{
  const h=fixture(t),pending=[];
  h.instance.children=Array.from({length:7},(_,index)=>Object.assign({},h.instance,{
    id:'I1:'+index+';60:'+index,parent:h.instance,children:[],
  }));
  const getNode=h.figma.getNodeByIdAsync;
  h.figma.getNodeByIdAsync=id=>id.startsWith('60:')?new Promise(resolve=>pending.push(resolve)):getNode(id);
  const run=h.run();
  await until(()=>pending.length===4);
  assert(h.controller.stopAudit());
  const result=await run;
  assert.equal(result.lastAttempt.cancelled,true);
  assert.equal(result.hasAcceptedResult,false);
  pending.forEach(resolve=>resolve(null));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pending.length,4);
  assert(!h.posts.some(message=>message.type==='v3-audit-result'));
});

test('shared component catalogs apply to every channel and keep their lifecycle status',async t=>{
  const payload=structuredClone(embedded.payload),rows=payload.components.rows;
  const iconParent='1'.repeat(40),icon='2'.repeat(40),logo='3'.repeat(40),unknown='4'.repeat(40);
  const imageParent='5'.repeat(40),image='6'.repeat(40),mixedSourceImage='7'.repeat(40),desktopImage='8'.repeat(40);
  const missingSourceImage='9'.repeat(40),conflictedImage='0'.repeat(40);
  const imageLibrary='Сorp _ Image Library';
  payload.sources.sources.push(
    {id:1,catalogPath:'icons/Icons.json'},
    {id:2,catalogPath:'logotypes/Logotypes.json'},
    {id:3,catalogPath:'images/Сorp _ Image Library -- Продуктовые имиджи.json'},
  );
  rows[iconParent]={type:'component',name:'Glyph',library:'Icons',status:'active',role:'main',platforms:[],sources:[1]};
  rows[icon]={type:'variant',name:'Size=m',componentKey:iconParent};
  rows[logo]={type:'component',name:'Logotype',library:'Logotypes',status:'deprecated',role:'main',platforms:[],sources:[2]};
  rows[unknown]={...rows[iconParent],sources:[0]};
  rows[imageParent]={type:'component',name:'Product image',library:imageLibrary,status:'active',role:'main',platforms:[],sources:[3]};
  rows[image]={type:'variant',name:'Size=534, Crop=Center',componentKey:imageParent};
  rows[mixedSourceImage]={...rows[imageParent],sources:[3,0]};
  rows[desktopImage]={...rows[image],platforms:['Desktop']};
  rows[missingSourceImage]={...rows[imageParent],sources:[99]};
  rows[conflictedImage]={...rows[imageParent],conflicts:['Conflicting identity']};
  const index=createOfflineAuditIndex(payload,embedded.dataId);
  for(const key of [iconParent,icon,logo,imageParent,image]){
    const result=index.find(key);
    assert.equal(result.state,'found');
    assert.deepEqual(result.channels,['Desktop','MobileWeb','iOS','Android']);
  }
  assert.equal(index.find(logo).reference.status,'deprecated');
  assert.equal(index.find(unknown).state,'unknown');
  for(const key of [mixedSourceImage,missingSourceImage,conflictedImage]){
    assert.equal(index.find(key).state,'unknown');
  }
  assert.deepEqual(index.find(desktopImage).channels,['Desktop']);
  for(const [key,library] of [[icon,'Icons'],[image,imageLibrary]]){
    const h=fixture(t,{key,index:()=>index});
    const result=await h.run();
    assert(result.hasAcceptedResult,result.lastAttempt?.error);
    assert.equal(result.originalPayload.visibleViews.relevance.current[0].librarySource,library);
    assert.equal(result.originalPayload.visibleViews.wrongChannel.length,0);
    assert.equal(buildV3Groups(result.originalPayload).unconfirmed.entries.length,0);
  }
});

test('Design retries an initial failed Figma main read once and reuses its recovered key', async t => {
  const h = fixture(t);
  const readMain = h.instance.getMainComponentAsync;
  let reads = 0;
  h.instance.getMainComponentAsync = async () => {
    if (++reads === 1) throw Error('Temporary Figma network failure');
    return readMain();
  };
  const result = await h.run();
  assert(result.hasAcceptedResult, result.lastAttempt?.error);
  assert.equal(reads, 2);
  const views = result.originalPayload.visibleViews;
  assert.equal(views.relevance.current.find(item => item.id === h.instance.id)?.componentKey, legacyKey);
  assert.equal(views.relevance.unknown.length, 0);
  const calls = result.trace.sessions[0].native.componentTimings.calls.figmaGetMainComponentAsync;
  assert.equal(calls.count, 2);
  assert.equal(calls.failed, 1);
});

test('Design exports a layer ID and the final key read reason for failures and incomplete responses', async t => {
  const h = fixture(t);
  const originalMain = await h.instance.getMainComponentAsync();
  const probes = [
    {
      read: async attempt => {
        if (attempt === 1) throw Error('Temporary network failure');
        throw Error('Permission denied for PRIVATE_EXCEPTION_TEXT');
      },
      reads: 2,
      issue: /getMainComponentAsync.*после повтора.*access-denied/,
    },
    {read: async () => null, reads:1, issue: /пустой ответ/},
    {read: async () => Object.assign({}, originalMain, {key:''}), reads:1, issue: /отсутствует ключ/},
    {read: async () => Object.assign({}, originalMain, {key:undefined}), reads:1, issue: /отсутствует ключ/},
    {read: async () => Object.assign({}, originalMain, {remote:undefined}), reads:1, issue: /неполные сведения/},
    {
      read: async () => Object.defineProperty(Object.assign({}, originalMain), 'key', {
        get() { throw Error('Figma network problem'); },
      }),
      reads: 1,
      issue: /прочитать свойства основного компонента.*network/,
    },
  ];
  let nextId = 10;
  for (const probe of probes) {
    const id = '1:' + nextId++;
    probe.id = id;
    probe.actualReads = 0;
    const node = Object.assign({}, h.instance, {id, getMainComponentAsync: () => probe.read(++probe.actualReads)});
    h.page.children.push(node);
    h.page.selection.push(node);
  }

  const result = await h.run();
  assert(result.hasAcceptedResult, result.lastAttempt?.error);
  const views = result.originalPayload.visibleViews;
  assert.equal(views.relevance.unknown.length, probes.length);
  assert(views.relevance.current.some(item => item.id === h.instance.id));
  for (const probe of probes) {
    assert.equal(probe.actualReads, probe.reads);
    const item = views.relevance.unknown.find(item => item.id === probe.id);
    assert.equal(item?.componentKey, null);
    assert.equal(item.comparisonIssues.length, 1);
    assert.match(item.comparisonIssues[0], probe.issue);
  }
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_EXCEPTION_TEXT/);
});

for (const pendingAttempt of [1, 2]) {
  for (const interruption of ['Stop', 'page change']) {
    test(`Design ${interruption} interrupts the Figma main read on attempt ${pendingAttempt}`, async t => {
      const h = fixture(t);
      const readMain = h.instance.getMainComponentAsync;
      let reads = 0;
      let settleRead;
      h.instance.getMainComponentAsync = async () => {
        reads++;
        if (reads < pendingAttempt) throw Error('Initial Figma failure');
        if (reads > pendingAttempt) return readMain();
        return new Promise((resolve, reject) => {
          settleRead = () => {
            if (pendingAttempt === 1) reject(Error('Late Figma failure'));
            else resolve(readMain());
          };
        });
      };

      const run = h.run();
      await until(() => typeof settleRead === 'function');
      if (interruption === 'Stop') {
        assert(h.controller.stopAudit());
      } else {
        h.figma.currentPage = {id:'2:1',type:'PAGE',name:'Other page',children:[],selection:[]};
      }
      settleRead();
      const result = await run;
      assert.equal(result.hasAcceptedResult, false);
      if (interruption === 'Stop') assert.equal(result.lastAttempt.cancelled, true);
      else assert(h.posts.some(message => message.type === 'v3-audit-error' && message.code === 'AUDIT_SOURCE_CHANGED'));
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(reads, pendingAttempt);
      assert(!h.posts.some(message => message.type === 'v3-audit-result'));
    });
  }
}

test('Design keeps same-key ID differences in diagnostics and still reports a failed library lookup',async t=>{
  const h=fixture(t);
  const main=await h.instance.getMainComponentAsync();
  h.pending.set(legacyKey,Promise.resolve(Object.assign({},main,{id:'different-fixture-id'})));
  const first=await h.run();
  assert(first.hasAcceptedResult,first.lastAttempt?.error);
  assert.equal(first.originalPayload.visibleViews.relevance.current[0].libraryFreshness.reason,'publication-unconfirmed');
  assert.equal(buildV3Groups(first.originalPayload).unconfirmed.entries.length,0);

  h.figma.importComponentByKeyAsync=async()=>{throw Error('Library unavailable');};
  const second=await h.run();
  assert(second.hasAcceptedResult,second.lastAttempt?.error);
  const entries=buildV3Groups(second.originalPayload).unconfirmed.entries;
  assert.equal(entries.length,1);
  assert.equal(entries[0].item.libraryFreshness.reason,'component-import-failed');
});

test('offline Design measures actual Figma style and variable reads, including a refused lookup',async t=>{
  const h=fixture(t);
  let styleReads=0,variableReads=0;
  h.figma.getStyleByIdAsync=async()=>{styleReads++;throw Error('style unavailable');};
  h.figma.variables.getVariableByIdAsync=async()=>{variableReads++;return null;};
  h.instance.children=[{id:'1:3',type:'FRAME',name:'Styled layer',visible:true,parent:h.instance,children:[],
    fillStyleId:'local-style',fills:[{type:'SOLID',color:{r:0,g:0,b:0},boundVariables:{color:{type:'VARIABLE_ALIAS',id:'VariableID:999:1'}}}]}];
  const result=await h.run();
  assert(result.hasAcceptedResult,result.lastAttempt?.error);
  const {calls}=result.trace.sessions.find(session=>session.requestId===result.runId).native.componentTimings;
  assert(styleReads>0);
  assert.equal(calls.figmaGetStyleByIdAsync.count,styleReads);
  assert.equal(calls.figmaGetStyleByIdAsync.failed,styleReads);
  assert.equal(calls.figmaGetVariableByIdAsync.count,1);
  assert.equal(variableReads,1);
});

test('compiled plugin loads from the repository with Proxy unavailable and Stop preserves the result and focus',async t=>{
  const h=fixture(t,{built:true,delivery:pathname=>{
    if(pathname===compactPath)throw Error('ECONNREFUSED');
    assert.equal(pathname,repositoryPath);
    return Response.json(embedded);
  }}),getMain=h.instance.getMainComponentAsync;
  assert.deepEqual(h.calls,[]);
  let mainReads=0;
  h.instance.getMainComponentAsync=async()=>{mainReads++;return getMain();};
  const saved=await h.run();assert(saved.hasAcceptedResult,saved.lastAttempt?.error);
  assert.equal(mainReads,1);
  assert.equal(saved.dataId,embedded.dataId);
  assert.equal(saved.originalPayload.athenaIndex.source,'repository');
  const buildId=createHash('sha256').update(fs.readFileSync(path.join(__dirname,'../dist/build-inputs.json'))).digest('hex');
  assert.equal(saved.pluginBuildId,buildId);
  const capture=saved.trace.sessions.find(session=>session.requestId===saved.runId).native;
  assert.equal(capture.pluginBuildId,buildId);
  assert.equal(capture.componentTimings.calls.figmaImportComponentByKeyAsync.count,1);
  assert.equal(capture.componentTimings.calls.treeVisit.completed,1);
  assert.equal(capture.componentTimings.calls.componentProgress.completed,1);
  assert.equal(h.posts.filter(message=>message.type==='v3-audit-data-request'&&message.operation==='compact-index').length,1);
  let resolve;
  const reads=h.imports.length;
  h.pending.set(legacyKey,new Promise(done=>{resolve=done;}));
  assert(await h.controller.startAudit());
  await until(()=>h.imports.slice(reads).includes(legacyKey));
  assert(h.controller.stopAudit());await until(()=>!h.ui.busy());
  resolve(await h.instance.getMainComponentAsync());
  const stopped=h.ui.snapshot();
  assert.equal(stopped.lastAttempt.cancelled,true);
  assert.equal(stopped.runId,saved.runId);
  assert.deepEqual(stopped.originalPayload,saved.originalPayload);
  const pending=stopped.trace.sessions.find(session=>session.requestId===stopped.lastAttempt.requestId).native;
  assert.equal(pending.componentTimings.finished,false);
  assert.deepEqual(pending.componentTimings.calls.figmaImportComponentByKeyAsync,{count:1,completed:0,failed:0,totalMs:0,maxMs:0});
  assert.deepEqual(pending.componentTimings.calls.treeVisit,{count:1,completed:0,failed:0,totalMs:0,maxMs:0});
  assert(await h.ui.focus(saved.runId,saved.originalPayload.visibleViews.themization[0].focusActionId));
  assert.equal(h.focused()?.[0],h.instance);assert.deepEqual(h.calls,[compactPath,repositoryPath]);
});

test('the first Design check prefers Proxy and the next check reuses the verified index',async t=>{
  const h=fixture(t,{delivery:pathname=>{assert.equal(pathname,compactPath);return Response.json(embedded);}});
  assert.deepEqual(h.calls,[]);
  const first=await h.run();
  assert.deepEqual(h.progress.filter(message=>message.includes('Athena')),[
    'Читаем индексы Athena из Proxy…','Подготавливаем индексы Athena из Proxy…',
  ]);
  h.progress.length=0;
  const second=await h.run();
  assert(first.hasAcceptedResult,first.lastAttempt?.error);
  assert.equal(second.originalPayload.athenaIndex.source,'proxy');
  assert.equal(second.dataId,embedded.dataId);
  assert.notEqual(first.runId,second.runId);
  assert.deepEqual(h.calls,[compactPath]);
  assert.deepEqual(h.progress.filter(message=>message.includes('Athena')),['Подготавливаем индексы Athena из Proxy…']);
});

test('a missing compact-index route or file uses the repository',async t=>{
  for(const response of [new Response('Not found',{status:404}),Response.json({error:'AUDIT_ATHENA_INDEX_MISSING'},{status:503})]){
    const h=fixture(t,{delivery:pathname=>{
      if(pathname===compactPath)return response;
      assert.equal(pathname,repositoryPath);
      return Response.json(embedded);
    }});
    const result=await h.run();
    assert(result.hasAcceptedResult,result.lastAttempt?.error);
    assert.equal(result.originalPayload.athenaIndex.source,'repository');
    assert.equal(result.dataId,embedded.dataId);
    assert.deepEqual(h.calls,[compactPath,repositoryPath]);
    assert.deepEqual(h.progress.filter(message=>/^(Качаем|Подготавливаем) индексы/.test(message)),[
      'Качаем индексы','Подготавливаем индексы',
    ]);
    h.progress.length=0;
    assert.equal((await h.run()).originalPayload.athenaIndex.source,'repository');
    assert.deepEqual(h.calls,[compactPath,repositoryPath]);
    assert.deepEqual(h.progress.filter(message=>/^(Качаем|Подготавливаем) индексы/.test(message)),['Подготавливаем индексы']);
  }
});

function liquidGlassRegistry(indexId=embedded.dataId){
  const registry={schemaVersion:'apollo.legacy-components.v1',platform:'iOS',sourceIndexDataId:indexId,
    families:[{key:legacyKey,name:'Fixture',variantKeys:[],variantCondition:null}]};
  return Object.assign(registry,{registryId:createHash('sha256').update(JSON.stringify(registry)).digest('hex')});
}
function startupRegistry(){
 const catalog=structuredClone(require('./fixtures/glassur-catalog.json'));
 for(const family of catalog.targets)family.fileKey='SyntheticLibrary';
 const registry=Object.assign({},liquidGlassRegistry(),{scope:catalog.scope,migration:{schemaVersion:'apollo.liquid-glass-migration.v1',catalog}});
 delete registry.registryId;registry.registryId=createHash('sha256').update(JSON.stringify(registry)).digest('hex');
 return registry;
}
const pagesRegistries=registries=>Response.json({schemaVersion:'apollo.liquid-glass-pages.v1',registries});

test('Liquid Glass prefers the Proxy and uses GitHub Pages for a missing route, policy or Proxy',async t=>{
  const registry=liquidGlassRegistry(),otherId='1'.repeat(64);
  for(const [proxy,fromPages,indexFromPages] of [
    [()=>Response.json(Object.assign({},registry,{policySource:'package'})),false,false],
    [()=>new Response('<!DOCTYPE html>',{status:404}),true,false],
    [()=>Response.json({error:'AUDIT_LEGACY_COMPONENTS_NOT_CONFIGURED'},{status:503}),true,false],
    [()=>{throw Error('ECONNREFUSED');},true,true],
  ]){
    const h=fixture(t,{delivery:(pathname,options)=>{
      if(pathname===compactPath){if(indexFromPages)throw Error('ECONNREFUSED');return Response.json(embedded);}
      if(pathname===repositoryPath)return Response.json(embedded);
      if(pathname===legacyComponentsPath)return proxy();
      assert.equal(pathname,pagesRegistryPath);
      assert.equal(options.credentials,'omit');
      assert.equal(options.redirect,'error');
      return pagesRegistries({[otherId]:liquidGlassRegistry(otherId),[embedded.dataId]:registry});
    }});
    assert(h.controller.updateSetting('pickerLabel','iOS'));
    const result=await h.run();
    assert(result.hasAcceptedResult,result.lastAttempt?.error);
    assert.equal(result.originalPayload.liquidGlass.status,'connected');
    assert.equal(result.originalPayload.liquidGlass.source,fromPages?'repository':'package');
    assert.equal(result.originalPayload.report.liquidGlass.findings.length,1);
    assert.equal(result.dataId,embedded.dataId);
    assert.equal(h.posts.find(message=>message.operation==='legacy-components')?.dataId,embedded.dataId);
    const expected=[compactPath];
    if(indexFromPages)expected.push(repositoryPath);
    expected.push(legacyComponentsPath);
    if(fromPages)expected.push(pagesRegistryPath);
    assert.deepEqual(h.calls,expected);
  }
});

test('Liquid Glass refuses incompatible or invalid Pages registries while accepting the rest of the audit',async t=>{
  const otherId='1'.repeat(64);
  for(const [pages,error] of [
    [()=>pagesRegistries({[otherId]:liquidGlassRegistry(otherId)}),'AUDIT_LIQUID_GLASS_INDEX_NOT_PUBLISHED'],
    [()=>pagesRegistries({[embedded.dataId]:liquidGlassRegistry(otherId)}),'AUDIT_LIQUID_GLASS_DATA_INVALID'],
    [()=>pagesRegistries({[embedded.dataId]:Object.assign(liquidGlassRegistry(),{registryId:otherId})}),'AUDIT_LIQUID_GLASS_DATA_INVALID'],
    [()=>new Response(null,{status:404}),'AUDIT_LIQUID_GLASS_PAGES_UNAVAILABLE'],
  ]){
    const h=fixture(t,{delivery:pathname=>{
      if(pathname===compactPath)return Response.json(embedded);
      if(pathname===legacyComponentsPath)return new Response(null,{status:404});
      assert.equal(pathname,pagesRegistryPath);return pages();
    }});
    assert(h.controller.updateSetting('pickerLabel','iOS'));
    const result=await h.run();
    assert(result.hasAcceptedResult,result.lastAttempt?.error);
    assert.equal(result.originalPayload.liquidGlass.status,'unavailable');
    assert.equal(result.originalPayload.liquidGlass.error,error);
    assert.equal(result.originalPayload.report.liquidGlass.findings.length,0);
    assert.equal(result.dataId,embedded.dataId);
  }
});

test('Liquid Glass does not switch sources when Proxy reports an invalid registry',async t=>{
  const error='AUDIT_LEGACY_COMPONENTS_CONFIG_INVALID';
  const h=fixture(t,{delivery:pathname=>{
    if(pathname===compactPath)return Response.json(embedded);
    assert.equal(pathname,legacyComponentsPath);
    return Response.json({error},{status:503});
  }});
  assert(h.controller.updateSetting('pickerLabel','iOS'));
  const result=await h.run();
  assert(result.hasAcceptedResult,result.lastAttempt?.error);
  assert.equal(result.originalPayload.liquidGlass.error,error);
  assert.deepEqual(h.calls,[compactPath,legacyComponentsPath]);
});

test('Stop aborts the GitHub Pages Liquid Glass request',async t=>{
  let signal;
  const h=fixture(t,{delivery:(pathname,options)=>{
    if(pathname===compactPath)return Response.json(embedded);
    if(pathname===legacyComponentsPath)return new Response(null,{status:404});
    assert.equal(pathname,pagesRegistryPath);
    signal=options.signal;
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));
  }});
  assert(h.controller.updateSetting('pickerLabel','iOS'));
  assert(await h.controller.startAudit());
  await until(()=>!!signal);
  assert(h.controller.stopAudit());
  await until(()=>!h.ui.busy());
  assert(signal.aborted);
  assert.equal(h.ui.snapshot().lastAttempt.cancelled,true);
});

test('a corrupt index is refused from either source',async t=>{
  const invalid=()=>Response.json(Object.assign({},embedded,{dataId:'1'.repeat(64)}));
  for(const [proxy,repository] of [
    [invalid(),null],
    [new Response(Uint8Array.of(255)),null],
    [Response.json({error:'AUDIT_DATA_ASSET_MISMATCH'},{status:409}),null],
    [new Response(null,{status:404}),invalid()],
  ]){
    const h=fixture(t,{delivery:pathname=>pathname===compactPath?proxy:repository});
    assert.equal((await h.run()).lastAttempt.error,'AUDIT_ATHENA_INDEX_INVALID');
    assert.deepEqual(h.calls,repository?[compactPath,repositoryPath]:[compactPath]);
    assert(!h.progress.some(message=>message.startsWith('Подготавливаем индексы')));
  }
});

test('Stop aborts the initial index request and does not reuse the abandoned read',async t=>{
  let first=true,signal;
  const h=fixture(t,{delivery:(pathname,options)=>{
    assert.equal(pathname,compactPath);
    if(!first)return Response.json(embedded);
    first=false;signal=options.signal;
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));
  }});
  assert(await h.controller.startAudit());
  await until(()=>!!signal);
  assert(h.controller.stopAudit());
  await until(()=>!h.ui.busy());
  assert(signal.aborted);
  assert.equal(h.ui.snapshot().lastAttempt.cancelled,true);
  assert(!h.progress.some(message=>message.includes('Athena')));
  assert.equal((await h.run()).dataId,embedded.dataId);
  assert.deepEqual(h.calls,[compactPath,compactPath]);
});

test('tree timings count actual yields separately and preserve hidden and skipped branches',async()=>{
  const root={children:Array.from({length:256},()=>({}))};
  root.children.push({visible:false,children:[{}]},{skipChildren:true,children:[{}]});
  const timings=createComponentTimings();
  timings.start();
  await timings.measure('renderedTree',()=>traverseAuditTree([root],{
    timings,throwIfCancelled(){},isVisible:node=>node.visible!==false,
    getChildren:node=>node.children??[],visit:async node=>node.skipChildren?{skipChildren:true}:undefined,
  }));
  timings.finish();
  const {calls}=timings.snapshot();
  assert.equal(calls.treeCheckpoint.completed,259);
  assert.equal(calls.treeVisibility.completed,259);
  assert.equal(calls.treeVisit.completed,258);
  assert.equal(calls.treeChildren.completed,257);
  assert.equal(calls.treeEdgeGuard.completed,259);
  assert(calls.treeYield.completed>=1&&calls.treeYield.completed<calls.treeCheckpoint.completed);
  assert.equal(calls.treeCheckpointGuard.completed,calls.treeCheckpoint.completed+calls.treeYield.completed);
});

test('one offline tree uses fewer host turns and can stop from the existing UI reply',async t=>{
  let clock=Date.now()+100,turns=0,stopAfterReply=false,stopped=false,visits=0;
  t.mock.method(Date,'now',()=>clock);
  const root={children:Array.from({length:1024},()=>({}))};
  const release=setHostYieldTransport(ticket=>{
    turns++;
    queueMicrotask(()=>{if(stopAfterReply)stopped=true;assert(completeHostYield(ticket));});
  });
  t.after(release);
  async function traverse(offline){
    const timings=createComponentTimings(()=>clock);
    timings.start();
    await traverseAuditTree([root],{timings,prepareNodes:offline?async()=>{}:undefined,
      throwIfCancelled(){if(stopped)throw Error('AUDIT_CANCELLED');},
      visit:async()=>{visits++;clock+=2;},isVisible:()=>true,getChildren:node=>node.children??[],
    });
    return timings.snapshot().calls.treeYield.count;
  }
  const previous=await traverse(false);
  assert.equal(turns,0);
  const current=await traverse(true);
  assert.equal(visits,2050);
  assert.deepEqual([previous,current,turns],[256,64,64]);
  stopAfterReply=true;visits=0;
  await assert.rejects(traverse(true),/AUDIT_CANCELLED/);
  assert(visits>0&&visits<root.children.length);
});

test('component timing export counts overlap, failures and unfinished calls without recording call arguments',async()=>{
  let now=0, release;
  const timings=createComponentTimings(()=>now);
  timings.start();
  const pending=timings.measure('figmaGetStyleByIdAsync',()=>new Promise(done=>{release=done;}));
  now=5;
  const failed=timings.measure('figmaGetStyleByIdAsync',async()=>{now=10;throw Error('private style ID');});
  await assert.rejects(failed,/private style ID/);
  const partial=timings.snapshot();
  now=12;release(null);await pending;
  now=14;timings.finish();
  now=20;
  const complete=timings.snapshot();
  const trace=readTrace({schemaVersion:'apollo.v3-audit-trace.v1',requestId:'request',runId:'request',
    kind:'components',side:'native',events:[],componentTimings:Object.assign({},complete,{calls:Object.assign(
      {privateOperation:{count:1,completed:1,failed:0,totalMs:2,maxMs:2}},
      complete.calls,{customStyles:{count:0,completed:1,failed:0,totalMs:2,maxMs:2}},
    )})});
  assert.deepEqual(partial,{elapsedMs:10,finished:false,calls:{figmaGetStyleByIdAsync:{count:2,completed:1,failed:1,totalMs:5,maxMs:5}}});
  assert.deepEqual(trace.componentTimings,{elapsedMs:14,finished:true,calls:{figmaGetStyleByIdAsync:{count:2,completed:2,failed:1,totalMs:17,maxMs:12}}});
});

test('the latest Corp button failure survives a full trace export after automatic recheck',async t=>{
  const sent=[];
  const ui=createV3UiClient({send:message=>sent.push(message)});
  t.after(()=>ui.close());
  const schemaVersion='apollo.v3-audit-bridge.v1';
  const acceptCapture=requestId=>ui.accept({type:'v3-audit-result',schemaVersion,requestId,kind:'components',
    result:{runId:requestId,dataId:embedded.dataId,mutationAvailable:true,visibleViews:{},textReport:{facts:{texts:[]}}}});
  const check=runId=>{
    assert.equal(ui.start({requestId:runId,uiPreferences:{pickerLabel:'Desktop'}}),true);
    assert.equal(acceptCapture(runId),true);
  };
  async function refusedSwap(runId,recheckRequestId,nodeId){
    const action=ui.action('v3-action-0');
    const {requestId}=sent.at(-1);
    const trace=createRunTrace({requestId,runId,kind:'components',side:'native'},()=>0);
    trace.add('component-swap-failed',{
      stage:'verify-overrides',reason:'readback-mismatch',nodeId,fields:['textStyleId'],outcome:'restored',
    },true);
    assert.equal(ui.accept({type:'v3-audit-operation-error',schemaVersion,requestId,runId,recheckRequestId,
      code:'AUDIT_COMPONENT_SWAP_RESTORED',mutationStarted:true,trace:trace.snapshot()}),true);
    assert.equal(await action,false);
    assert.equal(acceptCapture(recheckRequestId),true);
    return trace.snapshot().firstFailure;
  }
  check('design-check-audit-1');
  await refusedSwap('design-check-audit-1','v3-recheck-2','old-label');
  check('design-check-audit-2');
  const latest=await refusedSwap('design-check-audit-2','v3-recheck-3','latest-label');
  const exported=ui.snapshot();
  assert.equal(exported.runId,'v3-recheck-3');
  assert.equal(exported.operation.status,'error');
  assert.equal(exported.trace.sessions.length,4);
  assert.equal(exported.trace.droppedSessions,2);
  const failures=exported.trace.sessions.flatMap(session=>session.native?.events.filter(event=>event.event==='component-swap-failed')||[]);
  assert.deepEqual(failures,[latest]);
  assert.equal(exported.trace.sessions.find(session=>session.native?.firstFailure?.nodeId==='latest-label').runId,'design-check-audit-2');
});

test('paint operation phase durations survive trace sanitization without exposing arguments',()=>{
  let now=10;
  const trace=createRunTrace({requestId:'operation',runId:'audit',kind:'components',side:'native'},()=>now);
  const finishVerification=trace.startPhase('source-verification');
  now=518;
  finishVerification('success');
  now=600;
  const finishImport=trace.startPhase('token-import');
  now=724.125;
  finishImport('error');
  const snapshot=trace.snapshot();
  snapshot.events[3].variableKey='private variable key';
  assert.deepEqual(readTrace(snapshot).events,[
    {sequence:1,elapsedMs:0,event:'operation-phase-start',stage:'source-verification'},
    {sequence:2,elapsedMs:508,event:'operation-phase-end',durationMs:508,stage:'source-verification',outcome:'success'},
    {sequence:3,elapsedMs:590,event:'operation-phase-start',stage:'token-import'},
    {sequence:4,elapsedMs:714.125,event:'operation-phase-end',durationMs:124.125,stage:'token-import',outcome:'error'},
  ]);
});

for(const breakProperties of [false,true])test('exact replacement verifies key and preserved properties: '+(!breakProperties?'success':'refused'),async t=>{
  const h=fixture(t,{breakProperties}),result=await h.run();assert(result.hasAcceptedResult,result.lastAttempt?.error);
  const action=result.originalPayload.visibleViews.themization[0].actions.find(action=>action.label==='Заменить');
  assert(action);
  assert.equal(await h.ui.action(action.id),!breakProperties);
  await until(()=>!h.ui.busy());
  const terminal=h.posts.find(message=>message.type.startsWith('v3-audit-operation-')&&message.mutationStarted);
  assert.equal(terminal.type,breakProperties?'v3-audit-operation-error':'v3-audit-operation-result');
  assert.equal(h.swaps(),1);
  assert.equal((await h.instance.getMainComponentAsync()).key,breakProperties?legacyKey:targetKey);
  assert.equal(h.instance.componentProperties[breakProperties?'Label#1':'Label#2'].value,'Example label');
  assert.deepEqual(h.calls,[]);
});


const desktopButton={
  sourceSet:embedded.payload.components.rows[legacyKey].componentKey,
  targetSet:embedded.payload.components.rows[targetKey].componentKey,
  sourceVariant:legacyKey,targetVariant:targetKey,
};
const mobileButton={
  sourceSet:'be77e05594a74e4e806c355db5140bb8f045d2f0',
  targetSet:'7fb0c8679c682f7f82c031538c1b9efef8d98f1c',
};
const mobileVariants={
  regular:{sourceVariant:'54c6017303f4117ab2a309d93fa94e4cc4c6eb43',targetVariant:'0077dfd69aa050e665ab0f62b1e4c507bcc24001'},
  iconOnly:{sourceVariant:'4b31aa9a481ef8769bec41f2d02231e9f4ae32c8',targetVariant:'63556d197203b5148e76c97d5b0f26ee819190be'},
};
function corpButtonFixture(h,mode,pair=desktopButton) {
  const instance=h.instance;
  const iconOnly=mode==='icon-only';
  const variants={View:'Primary',Size:'56',Shape:'Rectangular',SingleIcon:iconOnly?'True':'False',DisabledState:'True'};
  const family=key=>({id:key,type:'COMPONENT_SET',key});
  const component=(key,name,parent=null,variantProperties=null)=>({id:key,key,name,type:'COMPONENT',parent,variantProperties,remote:true,children:[]});
  const sourceFamily=mode==='missing-source-family'?null:family(pair.sourceSet);
  const source=component(pair.sourceVariant,'Corp variant',sourceFamily,variants);
  const targetVariants=mode==='wrong-target-variant'?Object.assign({},variants,{Size:'40'}):variants;
  const target=component(pair.targetVariant,'Core variant',family(mode==='wrong-target-family'?desktopButton.targetSet:pair.targetSet),targetVariants);
  const icons={default:component('default-glyph','diamonds'),left:component('selected-glyph','checkmark')};
  const addon=component('normal-addon','Icon-24'), spinnerAddon=component('spinner-addon','Spinner');
  const props=(kind,value)=>({type:kind,value});
  const text=(name,chars,visible=true)=>({id:'text:'+name,type:'TEXT',name,characters:chars,visible,fontName:{family:'Inter',style:'Regular'}});
  const frame=(name,children)=>({id:'frame:'+name,type:'FRAME',name,visible:true,children});
  const nested=(kind,name,selected,componentProperties,change)=>({
    id:kind,type:'INSTANCE',name,visible:true,children:[],componentProperties,
    getMainComponentAsync:async()=>selected,
    swapComponent(targetComponent) {selected=targetComponent;change?.(this,targetComponent);},
    setProperties(values){for(const key of Object.keys(values))this.componentProperties[key].value=values[key];},
  });
  const glyph=selected=>nested('left:glyph',selected.name,selected,{},(node,next)=>{
    if(mode==='lose-icon'&&next===icons.left)node.getMainComponentAsync=async()=>icons.default;
    else node.name=next.name;
  });
  function spin() {
    return nested('right:spinner','Spinner',component('spinner-24','Spinner'),{
      Size:props('VARIANT','24'), Static:props('BOOLEAN',true), Inverted:props('BOOLEAN',false),
    });
  }
  function side(name,selected,glyphChild) {
    const child=nested('addon:'+name,name,selected,
      {Type:props('VARIANT',selected===spinnerAddon?'Spinner':'Icon-24')},
      (node,next)=>{node.componentProperties.Type.value=next===spinnerAddon?'Spinner':'Icon-24';
        if(next===spinnerAddon)node.children=[spin()];});
    child.children=glyphChild?[glyphChild]:[spin()];
    return frame(name,[child]);
  }
  let main=source,swaps=0,undos=0,commits=0;
  const label='Отправить\nплатёж', hint='Скрытое пояснение';
  function setup(isSource) {
    const suffix=isSource?'corp':'core';
    const left=side('LeftAddon',addon,glyph(isSource?icons.left:icons.default));
    const right=side('RightAddon',isSource?spinnerAddon:addon,isSource?null:glyph(icons.default));
    instance.children=iconOnly?[left]:[left,frame('Text',[text('Label',isSource?label:'Label'),text('Hint',isSource?hint:'Hint',!isSource)]),right];
    function parentLinks(parent) {for(const node of parent.children||[]){node.parent=parent;parentLinks(node);}}
    parentLinks(instance);
    instance.componentProperties={
      ['✎ Label#'+suffix]:props('TEXT',isSource?label:'Label'),
      ['Hint#'+suffix]:props('BOOLEAN',!isSource),
      ['✎ Hint#'+suffix]:props('TEXT',isSource?hint:'Hint'),
      ['LeftAddon#'+suffix]:props('BOOLEAN',true),['RightAddon#'+suffix]:props('BOOLEAN',true),
      DisabledState:props('VARIANT','True'),SingleIcon:props('VARIANT',variants.SingleIcon),
    };
    if(!isSource&&mode==='ambiguous-label') {
      delete instance.componentProperties['✎ Label#core'];
      instance.componentProperties['✎ Label#alternate1']=props('TEXT','Label');
      instance.componentProperties['✎ Label#alternate2']=props('TEXT','Label');
    }
    if(iconOnly)for(const key of Object.keys(instance.componentProperties)) {
      if(/Label|Hint|RightAddon/.test(key))delete instance.componentProperties[key];
    }
  }
  const fixed=mode==='fixed-width';
  Object.assign(instance,{variantProperties:variants,layoutSizingHorizontal:fixed?'FIXED':'FILL',layoutSizingVertical:'HUG',width:260,height:56,
    resize(width,height){this.width=width;this.height=height;},
    getMainComponentAsync:async()=>main,
    swapComponent(next){
      if(mode==='swap-refused')throw Error('Figma swap failed before write');
      main=next;swaps++;setup(false);
      if(fixed){this.width=180;this.layoutSizingHorizontal='HUG';}
      if(mode==='swap-interrupted')throw Error('Figma swap failed after write');
    },
    setProperties(values){
      for(const [key,value] of Object.entries(values)) {
        this.componentProperties[key].value=value;
        const [visibleLabel,hiddenHint]=this.children[1].children;
        if(key.startsWith('✎ Label#'))visibleLabel.characters=value;
        if(key.startsWith('✎ Hint#'))hiddenHint.characters=value;
        if(key.startsWith('Hint#'))hiddenHint.visible=value;
      }
    },
  });
  setup(true);
  h.figma.importComponentByKeyAsync=async key=>{
    assert.equal(key,pair.targetVariant);
    if(mode==='missing-target')throw Error('Figma target unavailable');
    if(mode==='change-text') {
      instance.componentProperties['✎ Label#corp'].value='Ручная правка';
      instance.children[1].children[0].characters='Ручная правка';
    }
    return target;
  };
  h.figma.commitUndo=()=>{commits++;};
  h.figma.triggerUndo=()=>{undos++;main=source;setup(true);};
  const read=async()=>{
    const [left,content,right]=instance.children;
    return {key:(await instance.getMainComponentAsync()).key, label:content?.children[0].characters,
      hint:content?.children[1].characters,hintVisible:content?.children[1].visible,
      glyph:(await left.children[0].children[0].getMainComponentAsync()).key,
      spinner:right?.children[0].componentProperties.Type.value,
      disabled:instance.componentProperties.DisabledState.value,layout:instance.layoutSizingHorizontal,width:instance.width};
  };
  return {source,target,read,stats:()=>({swaps,undos,commits})};
}

for (const mode of ['late reset','persistent reset','equivalent icon ID','compiled late reset']) {
  test('Corp Button verifies nested component properties after restoring paint: '+mode,async t=>{
    const h=mode==='compiled late reset'?fixture(t,{built:true,delivery:()=>Response.json(embedded)}):fixture(t);
    const pair=corpButtonFixture(h,'keep');
    const addon=()=>h.instance.children[0].children[0];
    const equivalent=mode==='equivalent icon ID';
    const key=equivalent?'Icon#addon':'Custom label#addon';
    const type=equivalent?'INSTANCE_SWAP':'TEXT';
    const sourceValue=equivalent?'2:104':'Private nested label';
    const coreValue=equivalent?'2:105':'Default nested label';
    const manual={type:'VARIABLE_ALIAS',id:'manual-nested-color'};
    const core={type:'VARIABLE_ALIAS',id:'core-default-color'};
    let writes=0;
    function setAddonProperty(value) {
      addon().componentProperties[key]={type,value};
      const write=addon().setProperties;
      addon().setProperties=function(updates){
        writes++;
        if(mode==='persistent reset'&&writes===2)return;
        write.call(this,updates);
      };
    }
    setAddonProperty(sourceValue);
    if(equivalent){
      const lookup=h.figma.getNodeByIdAsync;
      h.figma.getNodeByIdAsync=async id=>[sourceValue,coreValue].includes(id)
        ? {id,type:'COMPONENT',key:'same-published-icon-key'} : lookup(id);
    }else{
      pair.target.boundVariables={fills:[core]};
      h.instance.boundVariables={fills:[manual]};
      h.instance.overrides=[{id:h.instance.id,overriddenFields:['boundVariables']}];
      h.figma.variables.getVariableByIdAsync=async id=>({id});
      h.figma.variables.setBoundVariableForPaint=(paint,field,variable)=>({...paint,boundVariables:{[field]:{...manual,id:variable.id}}});
      Object.defineProperty(h.instance,'fills',{get(){
        return [{type:'SOLID',color:{r:0,g:0,b:0},boundVariables:{color:this.boundVariables.fills[0]}}];
      },set(paints){
        this.boundVariables.fills=[paints[0].boundVariables.color];
        addon().componentProperties[key].value=coreValue;
      }});
    }
    const swap=h.instance.swapComponent;
    h.instance.swapComponent=function(target){
      swap.call(this,target);
      setAddonProperty(coreValue);
      if(!equivalent)this.boundVariables={fills:[core]};
    };
    const undo=h.figma.triggerUndo;
    h.figma.triggerUndo=()=>{
      undo();
      setAddonProperty(sourceValue);
      if(!equivalent)h.instance.boundVariables={fills:[manual]};
    };
    const before=await pair.read(), result=await h.run();
    const action=result.originalPayload.visibleViews.themization.find(item=>item.nodeId===h.instance.id).actions[0];
    const failed=mode==='persistent reset';
    assert.equal(await h.ui.action(action.id),!failed);
    await until(()=>!h.ui.busy());
    assert.deepEqual(await pair.read(),{...before,key:failed?legacyKey:targetKey});
    assert.equal(addon().componentProperties[key].value,equivalent?coreValue:sourceValue);
    assert.equal(writes,equivalent?0:2);
    const attempt=h.ui.snapshot().trace.sessions.find(item=>item.requestId!==item.runId);
    const events=attempt.native.events;
    assert.doesNotMatch(JSON.stringify(events),/Private nested label|Default nested label|same-published-icon-key/);
    if(!equivalent){
      const properties=[{name:'Custom label',type:'TEXT',reason:'value-changed'}];
      assert(events.some(event=>event.event==='component-swap-properties'&&event.outcome==='write-retried'));
      if(failed){
        const failure=events.find(event=>event.event==='component-swap-failed');
        assert.equal(failure.nodeId,addon().id);
        assert.equal(failure.outcome,'restored');
        assert.deepEqual(failure.properties,properties);
      }else{
        assert.deepEqual(events.find(event=>event.event==='component-swap-properties').properties,properties);
      }
    }
  });
}

for (const mode of ['core defaults','manual binding','manual solid paint','manual binding equal to default','unbound property','edited before write','undo selection','new selection','empty selection']) {
  test('Corp Button bindings and selection preserve '+mode,async t=>{
    const h=fixture(t),pair=corpButtonFixture(h,'keep');
    const alias=id=>({type:'VARIABLE_ALIAS',id});
    const corp=alias('corp-default-private'),core=alias('core-default-private'),manual=alias('manual-binding-private');
    const manualPaint=mode==='manual solid paint', manualScalar=mode==='manual binding', unbound=mode==='unbound property';
    const aggregateOverride=mode==='manual binding equal to default';
    const rollback=['undo selection','new selection','empty selection'].includes(mode);
    pair.source.boundVariables={fills:[corp],opacity:corp};
    pair.target.boundVariables={fills:[core],opacity:core};
    const originalBindings={fills:[manualPaint?manual:corp],opacity:manualScalar?manual:corp};
    if(unbound)delete originalBindings.opacity;
    if(rollback)originalBindings.effects=[manual];
    h.instance.overrides=mode==='core defaults'?[]:[{id:h.instance.id,overriddenFields:['boundVariables']}];
    h.instance.boundVariables=originalBindings;
    const branch=binding=>[{type:'FRAME',name:'Text',children:[{type:'TEXT',name:'Label',boundVariables:{fills:[binding]}}]}];
    pair.source.children=branch(corp);
    pair.target.children=branch(core);
    const setLabelBinding=binding=>{
      const label=h.instance.children[1].children[0];
      label.boundVariables={fills:[binding]};
    };
    setLabelBinding(corp);
    let paintWrites=0,nodeWrites=0;
    h.figma.variables.getVariableByIdAsync=async id=>({id});
    h.figma.variables.setBoundVariableForPaint=(paint,field,variable)=>Object.assign({},paint,{boundVariables:{[field]:alias(variable.id)}});
    Object.defineProperty(h.instance,'fills',{get(){
      return [{type:'SOLID',color:{r:0,g:0,b:0},boundVariables:{color:this.boundVariables.fills[0]}}];
    },set(paints){paintWrites++;this.boundVariables.fills=[paints[0].boundVariables.color];}});
    h.instance.setBoundVariable=function(field,variable){
      nodeWrites++;
      if(variable)this.boundVariables[field]=alias(variable.id);
      else delete this.boundVariables[field];
    };
    const swap=h.instance.swapComponent;
    h.instance.swapComponent=function(target){
      swap.call(this,target);
      this.boundVariables={opacity:{id:core.id,type:core.type},fills:[core]};
      setLabelBinding(core);
    };
    const resolver=h.figma.getNodeByIdAsync;
    const jumped={id:'5:7',type:'FRAME',parent:h.page};
    const userChoice={id:'5:8',type:'FRAME',parent:h.page};
    const selectedBeforeUndo=mode==='empty selection'?[]:mode==='undo selection'?[h.instance,userChoice]:[h.instance];
    const undo=h.figma.triggerUndo;
    h.figma.triggerUndo=()=>{
      undo();
      h.instance.boundVariables=originalBindings;
      setLabelBinding(corp);
      h.page.selection=[jumped];
    };
    let readsAfterUndo=0;
    h.figma.getNodeByIdAsync=async id=>{
      if(mode==='new selection'&&pair.stats().undos&&id===h.instance.id&&++readsAfterUndo===2)h.page.selection=[userChoice];
      return id===userChoice.id?userChoice:resolver(id);
    };
    const importCore=h.figma.importComponentByKeyAsync;
    let readyToReplace=false;
    h.figma.importComponentByKeyAsync=async key=>{
      if(readyToReplace&&mode==='edited before write')h.instance.boundVariables=Object.assign({},originalBindings,{opacity:manual});
      return importCore(key);
    };
    const before=await pair.read();
    const captured=await h.run();
    h.page.selection=selectedBeforeUndo;
    const action=captured.originalPayload.visibleViews.themization.find(item=>item.nodeId===h.instance.id).actions[0];
    const blocked=mode==='edited before write';
    readyToReplace=true;
    assert.equal(await h.ui.action(action.id),!rollback&&!blocked);
    await until(()=>!h.ui.busy());
    const result=h.ui.snapshot();
    const attempt=result.trace.sessions.find(item=>item.requestId!==item.runId);
    const events=attempt.native.events;
    const selection=events.filter(event=>event.event==='component-swap-selection');
    assert.doesNotMatch(JSON.stringify(events),/default-private|binding-private/);
    if(blocked){
      assert.deepEqual(pair.stats(),{swaps:0,undos:0,commits:0});
      const diagnostic=events.find(event=>event.event==='component-swap-failed');
      assert(diagnostic);
      assert.equal(diagnostic.stage,'verify-source');
      assert(events.some(event=>(event.fields||[]).includes('boundVariables')));
      return;
    }
    if(rollback){
      assert.deepEqual(await pair.read(),before);
      assert.equal(pair.stats().undos,1);
      assert.equal(attempt.native.firstFailure.stage,'verify-overrides');
      assert.deepEqual(attempt.native.firstFailure.fields,['boundVariables','effects']);
      assert.deepEqual(selection.map(event=>event.stage),['before-swap','before-undo','after-undo','finish-undo-selection']);
      assert.deepEqual(selection[1].nodeIds,selectedBeforeUndo.map(node=>node.id));
      assert.deepEqual(selection[2].nodeIds,[jumped.id]);
      const finalSelection=mode==='new selection'?[userChoice]:selectedBeforeUndo;
      assert.deepEqual(h.page.selection,finalSelection);
      assert.deepEqual(selection[3].nodeIds,finalSelection.map(node=>node.id));
      assert.equal(selection[3].outcome,mode==='new selection'?'new-selection':'restored');
      assert.equal(h.focused(),null);
      return;
    }
    assert.deepEqual(await pair.read(),Object.assign({},before,{key:targetKey}));
    assert.deepEqual(h.instance.boundVariables.fills,[manualPaint?manual:aggregateOverride?corp:core]);
    assert.deepEqual(h.instance.boundVariables.opacity,unbound?undefined:manualScalar?manual:aggregateOverride?corp:core);
    assert.deepEqual(h.instance.children[1].children[0].boundVariables.fills,[core]);
    assert.equal(nodeWrites,manualScalar||unbound||aggregateOverride?1:0);
    assert.equal(paintWrites,manualPaint||aggregateOverride?1:0);
    assert(events.some(event=>event.event==='component-swap-bindings'&&event.outcome==='core-default'));
    assert.deepEqual(h.page.selection,[h.instance]);
  });
}

for (const scenario of ['Input value and error','PureCell two rows and a custom nested variant','PureCell unmapped nested variant']) {
  test('Corp migration '+scenario,async t=>{
    const cell=scenario.startsWith('PureCell');
    const missing=scenario.includes('unmapped');
    const family=cell?'PureCell':'Input';
    const variants=cell?{GraphicsSide:'Left'}:{Size:'56',FilledState:'True',ErrorState:'True',ActiveState:'True',DisabledState:'False',OuterLabel:'True'};
    const payload=structuredClone(embedded.payload);
    const from=payload.components.rows[legacyKey].componentKey,to=payload.components.rows[targetKey].componentKey;
    const rows=payload.components.rows;
    rows[from].name=(cell?'[D][Corporate] ':'[M][AO] ')+family;
    rows[to].name=(cell?'[D] ':'[M] ')+family;
    payload.theming.pairs[0].state='verified-migration-v1';
    if(!cell)payload.theming.pairs[0].platform='MobileWeb';
    const parent=key=>({key,type:'COMPONENT_SET'});
    const comp=(key,layout,group)=>({key,id:key,type:'COMPONENT',name:key,remote:true,children:[],variantProperties:layout,parent:parent(group)});
    const old=comp(legacyKey,variants,from),core=comp(targetKey,variants,to);
    const movedKeys=[];
    function part(pos,oldType,newType,altType) {
      const prefix=String(pos);
      const oldFamily=prefix+'a',newFamily=prefix+'b';
      const old=comp(prefix+'c',{Type:oldType},oldFamily);
      const core=comp(prefix+'d',{Type:newType},newFamily);
      const alt=comp(prefix+'e',{Type:'Text 13'},oldFamily);
      const altTarget=comp(prefix+'f',{Type:altType},newFamily);
      const text=(id,value)=>({id,type:'TEXT',name:'Text',children:[],visible:true,characters:value,fontName:{family:'Inter',style:'Regular'}});
      for(const definition of [old,core,alt,altTarget])definition.children=[text(definition.key+'-definition','Библиотечное значение')];
      function instance(name,main,value) {
        const instance={id:'1:'+(20+pos),type:'INSTANCE',visible:true,name,children:[text('1:'+(30+pos),value)],
          getMainComponentAsync:async()=>main,
          get componentProperties(){return {Type:{type:'VARIANT',value:main.variantProperties.Type}};},
          swapComponent(next){movedKeys.push(next.key);main=next;this.children[0].characters='Библиотечное значение';},
        };
        return instance;
      }
      const row=Object.assign({},rows[to],{role:'part'});
      rows[oldFamily]=Object.assign({},row,{status:'scheduled'});
      rows[newFamily]=row;
      for(const c of [old,core,alt,altTarget])rows[c.key]={type:'variant',componentKey:c.parent.key};
      return {old,core,alt,altTarget,instance};
    }
    const left=part(2,cell?'Text 16':'Normal',cell?'Title 16-20':'Normal','Subtitle 13-16');
    const right=part(3,cell?'Text 14':'Error',cell?'Subvalue 14-20':'Error','Subvalue 13-16');
    if(cell)payload.theming.pairs[0].nested=Object.assign({[left.old.key]:left.core.key,[right.old.key]:right.core.key},
      missing?{}:{[right.alt.key]:right.altTarget.key});
    const h=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)});
    const texts=cell?['Первая строка','Вторая строка']:['Введённое значение','Текст ошибки'];
    const names=cell?['RowTitle','RowValue']:['Value','ErrorMessage'];
    const createRows=(type,values,override=false)=>[left,right].map((p,i)=>{
      const main=override&&i===1?p.alt:p[type];
      const child=p.instance(names[i],main,values[i]);
      return cell?{id:'1:'+(40+i),type:'FRAME',name:'Row',visible:true,children:[child]}:child;
    });
    old.children=createRows('old',['Библиотечное значение','Библиотечное значение']);
    core.children=createRows('core',['Библиотечное значение','Библиотечное значение']);
    let current=old,swaps=0;
    function fill(main,values,override=false){
      h.instance.children=createRows(main,values,override);
      const parents=(parent)=>{for(const child of parent.children||[]){child.parent=parent; parents(child);}};
      parents(h.instance);
    }
    Object.assign(h.instance,{getMainComponentAsync:async()=>current,componentProperties:{},
      swapComponent(target){swaps++;current=target;fill('core',['Библиотечное значение','Библиотечное значение']);}});
    h.figma.importComponentByKeyAsync=async key=>{
      if(key===targetKey)return core;
      assert.equal(key,right.altTarget.key);
      return right.altTarget;
    };
    h.figma.loadFontAsync=async()=>{};
    h.figma.commitUndo=()=>{};
    h.figma.triggerUndo=()=>{current=old;fill('old',texts,cell);};
    fill('old',texts,cell);
    if(!cell)assert(h.controller.updateSetting('pickerLabel','MobileWeb'));
    const audit=await h.run();
    assert(audit.originalPayload.visibleViews.themization[0],audit.lastAttempt?.error);
    const action=audit.originalPayload.visibleViews.themization[0].actions[0];
    assert.equal(await h.ui.action(action.id),!missing,JSON.stringify(h.posts.findLast(x=>x.trace?.firstFailure)?.trace.firstFailure));
    await until(()=>!h.ui.busy());
    if(missing)assert.equal(h.ui.snapshot().operation.message,'Для части настроек компонента нет подтверждённой замены в Core.');
    assert.equal(swaps,missing?0:1);
    assert.equal(current,missing?old:core);
    const visibleParts=h.instance.children.map(n=>cell?n.children[0]:n);
    assert.deepEqual(visibleParts.map(n=>n.children[0].characters),texts);
    assert.deepEqual(await Promise.all(visibleParts.map(n=>n.getMainComponentAsync())),
      missing?[left.old,right.alt]:[left.core,cell?right.altTarget:right.core]);
    assert.deepEqual(movedKeys,cell&&!missing?[right.altTarget.key]:[]);
  });
}

const buttonSuccessCases = ['keep','icon-only','fixed-width'];
const buttonRollbackCases = ['lose-icon','ambiguous-label','swap-interrupted'];
const buttonNoWriteCases = ['change-text','swap-refused','missing-target','wrong-target-variant','missing-source-family'];
for (const mode of [...buttonSuccessCases,...buttonRollbackCases,...buttonNoWriteCases]) {
  test('Corp Button card '+mode+' preserves or restores the original settings',async t=>{
    const h=fixture(t), pairing=corpButtonFixture(h,mode);
    const before=await pairing.read(), result=await h.run();
    assert(result.hasAcceptedResult,result.lastAttempt?.error);
    const action=result.originalPayload.visibleViews.themization.find(row=>row.nodeId===h.instance.id).actions.find(item=>item.label==='Заменить');
    assert(action);
    const success=buttonSuccessCases.includes(mode);
    assert.equal(await h.ui.action(action.id),success);
    await until(()=>!h.ui.busy());
    const state=await pairing.read();
    assert.deepEqual(state,Object.assign({},before,
      success?{key:targetKey}:mode==='change-text'?{label:'Ручная правка'}:{}));
    assert.deepEqual(pairing.stats(),success?{swaps:1,undos:0,commits:2}:
      buttonRollbackCases.includes(mode)?{swaps:1,undos:1,commits:1}:{swaps:0,undos:0,commits:mode==='swap-refused'?1:0});
    const attempt=h.ui.snapshot().trace.sessions.find(session=>session.requestId!==session.runId);
    if(mode==='keep'){
      const phaseNames=attempt.native.events.filter(event=>event.event==='operation-phase-end').map(event=>event.stage);
      assert.deepEqual(phaseNames,['read-source','import-target','verify-target','verify-source','plan-overrides','prepare-undo','swap-component','restore-overrides','verify-overrides','commit-swap']);
    }
    const expected={
      'missing-target':['import-target','import-component','native-refused',[],'blocked'],
      'wrong-target-variant':['verify-target','verify-target','target-mismatch',['mainComponent'],'blocked'],
      'ambiguous-label':['restore-overrides','match-component-property','ambiguous-property',['componentProperties'],'restored'],
      'swap-refused':['swap-component','swap-component','native-write-failed',['mainComponent'],'not-applied'],
      'swap-interrupted':['swap-component','swap-component','native-write-failed',['mainComponent'],'restored'],
    }[mode];
    if(expected){
      const failure=attempt.native.events.find(event=>event.event==='component-swap-failed');
      assert(failure,'the exported operation must identify the failed step');
      assert.deepEqual([failure.stage,failure.callsite,failure.reason,failure.fields,failure.outcome],expected);
      assert.equal(failure.nodeId,h.instance.id);
      assert.deepEqual(attempt.native.firstFailure,failure);
      assert.doesNotMatch(JSON.stringify(attempt.native),/Figma target unavailable|Figma swap failed|Скрытое пояснение/);
    }
    assert.deepEqual(h.calls,[]);
  });
}

test('compiled Corp Button reports the failed method after restoring the original',async t=>{
 const h=fixture(t,{built:true,delivery:pathname=>{
  assert.equal(pathname,compactPath);
  return Response.json(embedded);
 }});
 const pair=corpButtonFixture(h,'ambiguous-label');
 const result=await h.run();
 const row=result.originalPayload.visibleViews.themization.find(item=>item.nodeId===h.instance.id);
 assert.equal(await h.ui.action(row.actions[0].id),false);
 await until(()=>!h.ui.busy());
 assert.equal((await pair.read()).key,legacyKey);
 const native=h.ui.snapshot().trace.sessions.find(session=>session.requestId!==session.runId).native;
 assert.equal(native.firstFailure.callsite,'match-component-property');
 assert.equal(native.firstFailure.reason,'ambiguous-property');
 assert(native.events.some(event=>event.event==='operation-phase-end'&&event.stage==='verify-rollback'&&event.outcome==='success'));
});

function mobileButtonIndex(pair,iconOnly){
  const payload=structuredClone(embedded.payload);
  const original=payload.theming.pairs[0];
  const rows=payload.components.rows;
  const properties={View:'Primary',Size:'56',Shape:'Rectangular',SingleIcon:iconOnly?'True':'False',DisabledState:'True'};
  const name=Object.entries(properties).map(([key,value])=>key+'='+value).join(', ');
  rows[pair.sourceSet]=Object.assign({},rows[original.sourceKey],{name:'[M][Corporate] Button',platforms:['MobileWeb']});
  rows[pair.targetSet]=Object.assign({},rows[original.targetKey],{name:'[M] Button',platforms:['MobileWeb']});
  rows[pair.sourceVariant]={type:'variant',name,componentKey:pair.sourceSet};
  rows[pair.targetVariant]={type:'variant',name,componentKey:pair.targetSet};
  payload.theming.pairs.push({sourceKey:pair.sourceSet,targetKey:pair.targetSet,platform:'MobileWeb',state:'verified-family',
    mapped:{[pair.sourceVariant]:{targetKey:pair.targetVariant,properties}}});
  return createOfflineAuditIndex(payload,embedded.dataId);
}

test('an exact unpaired FilterTag variant reaches its card from the offline audit',async t=>{
  const payload=structuredClone(embedded.payload);
  const variant=payload.components.rows[legacyKey];
  payload.components.rows[variant.componentKey].name='[D][Corporate] FilterTag';
  variant.name='View=❌ Outlined, Size=48, Shape=Rectangular, SelectedState=False, DisabledState=False, ClearButton=False';
  payload.theming.pairs=[];
  const index=createOfflineAuditIndex(payload,embedded.dataId);
  const h=fixture(t,{index:()=>index});
  const result=await h.run();
  assert(result.hasAcceptedResult,result.lastAttempt?.error);
  const card=buildV3Groups(result.originalPayload,{pickerLabel:'Desktop'}).baseCategories
    .find(category=>category.id==='corporateComponents').entries[0];
  assert.equal(card.displayName,'[D][Corporate] FilterTag');
  assert.equal(card.item.filterTagVariant.View,'❌ Outlined');
  assert.match(card.messages[0],/^Вариант Outlined · размер 48/);
  assert.equal(card.messages[1],'У Outlined нет прямой пары в Core.');
  assert.deepEqual(card.actions,[]);
});

for(const mode of ['filled','muted','changed-target']){
  test('manual FilterTag replacement uses the chosen Core key '+mode,async t=>{
    const payload=structuredClone(embedded.payload);
    const rows=payload.components.rows;
    const legacy=rows[legacyKey];
    const sourceFamily=legacy.componentKey;
    const view={Size:'48',Shape:'Rectangular',SelectedState:'False',DisabledState:'False',ClearButton:'False'};
    const name=properties=>Object.entries(properties).map(([key,value])=>key+'='+value).join(', ');
    Object.assign(rows[sourceFamily],{name:'[M][Corporate] FilterTag',library:'Web _ Core',platforms:['MobileWeb']});
    legacy.name=name(Object.assign({View:'❌ Outlined'},view));
    payload.theming.pairs=[];
    const targets={};
    for(const [kind,style] of [['filled','Filled'],['muted','Muted']]){
      const family=kind+'-family',key=kind+'-variant';
      const properties=Object.assign({},view,{ClearButton:kind==='muted'?'True':'False'});
      rows[family]=Object.assign({},rows[sourceFamily],{name:'[M] FilterTag_'+style,status:'active'});
      rows[key]={type:'variant',name:name(properties),componentKey:family};
      targets[kind]={id:key,key,type:'COMPONENT',children:[],variantProperties:properties,
        parent:{key:family,type:'COMPONENT_SET',componentPropertyDefinitions:{'Label#2':{type:'TEXT',defaultValue:'Default label'}}}};
    }
    const index=createOfflineAuditIndex(payload,embedded.dataId);
    const h=fixture(t,{index:()=>index});
    const main=await h.instance.getMainComponentAsync();
    main.parent.componentPropertyDefinitions={'Label#1':{type:'TEXT',defaultValue:'Default label'}};
    Object.assign(main,{variantProperties:Object.assign({View:'❌ Outlined'},view)});
    for(const target of Object.values(targets))h.pending.set(target.key,target);
    const result=await h.run();
    assert(result.hasAcceptedResult,result.lastAttempt?.error);
    const card=buildV3Groups(result.originalPayload,{pickerLabel:'Desktop'}).baseCategories
      .find(category=>category.id==='corporateComponents').entries[0];
    assert.deepEqual(card.actions.map(action=>[action.kind,action.targetName]),[
      ['choose-component','[M] FilterTag_Filled'],['choose-component','[M] FilterTag_Muted'],
    ]);
    assert(card.messages.includes('[M] FilterTag_Muted · кнопка очистки — вкл.'));
    assert.equal(h.swaps(),0);
    const useMuted=mode!=='filled';
    if(mode==='changed-target')targets.muted.variantProperties.ClearButton='False';
    assert.equal(await h.ui.action(card.actions[Number(useMuted)].id),mode!=='changed-target');
    await until(()=>!h.ui.busy());
    assert.equal(h.swaps(),mode==='changed-target'?0:1);
    const final=await h.instance.getMainComponentAsync();
    assert.equal(final.key,mode==='changed-target'?legacyKey:targets[mode].key);
    assert.equal(Object.values(h.instance.componentProperties)[0].value,'Example label');
  });
}

for(const mode of ['fixed-width','icon-only','lose-icon','wrong-target-family','desktop-audit']){
  test('MobileWeb Corp Button card '+mode,async t=>{
    const iconOnly=mode==='icon-only';
    const pair=Object.assign({},mobileButton,iconOnly?mobileVariants.iconOnly:mobileVariants.regular);
    const index=mobileButtonIndex(pair,iconOnly);
    let loads=0;
    const h=fixture(t,{key:pair.sourceVariant,index(){
      if(++loads===2&&mode==='fixed-width'){
        h.observeChange({nodeChanges:[
          {id:h.instance.id,node:h.instance,type:'PROPERTY_CHANGE',properties:['mainComponent','width','height']},
          {id:'I'+h.instance.id+';57:321',type:'PROPERTY_CHANGE',properties:['componentProperties']},
        ]});
      }
      return index;
    }});
    const button=corpButtonFixture(h,mode,pair);
    if(mode!=='desktop-audit')assert(h.controller.updateSetting('pickerLabel','MobileWeb'));
    h.instance.name='Corporate';
    const before=await button.read(), result=await h.run();
    assert(result.hasAcceptedResult,result.lastAttempt?.error);
    const finding=result.originalPayload.visibleViews.themization.find(row=>row.nodeId===h.instance.id);
    assert.equal(finding.recommendation,'[M] Button');
    assert.equal(finding.name,'[M][Corporate] Button');
    assert.equal(finding.replacementComponentKey,pair.targetVariant);
    const action=finding.actions.find(item=>item.label==='Заменить');
    const success=mode==='fixed-width'||iconOnly||mode==='desktop-audit';
    assert.equal(await h.ui.action(action.id),success);
    await until(()=>!h.ui.busy());
    assert.deepEqual(await button.read(),Object.assign({},before,success?{key:pair.targetVariant}:{}));
    assert.deepEqual(button.stats(),success?{swaps:1,undos:0,commits:2}:
      mode==='lose-icon'?{swaps:1,undos:1,commits:1}:{swaps:0,undos:0,commits:0});
    if(mode==='fixed-width'){
      const recheck=h.ui.snapshot();
      assert.equal(recheck.sourceChange?.reason,'swap-branch-unobserved');
      assert(recheck.originalPayload.mutationAvailable);
    }
    assert.deepEqual(h.calls,[]);
  });
}

for(const paired of [true,false])test('multi-property rendered swap events '+(paired?'leave the other Corporate card actionable':'require a root swap event'),async t=>{
  let captures=0;
  const h=fixture(t,{index(){
    if(++captures===2){
      const prefix='I'+h.instance.id+';';
      const changes=[
        {type:'PROPERTY_CHANGE',node:h.instance,id:h.instance.id,properties:['mainComponent','name','width','height','componentProperties']},
        {type:'PROPERTY_CHANGE',id:prefix+'34461:40382',properties:['name','width','height']},
        {type:'PROPERTY_CHANGE',id:prefix+'34461:40381',properties:['name','componentProperties']},
      ];
      h.observeChange({nodeChanges:paired?changes:changes.slice(1)});
    }
    return getFixtureIndex();
  }});
  Object.assign(h.instance,{width:260,height:56});
  let siblingMain=await h.instance.getMainComponentAsync();
  const sibling=Object.assign({},h.instance,{
    id:'3:1', getMainComponentAsync:async()=>siblingMain,
    swapComponent(next){
      siblingMain=next;
      this.componentProperties={'Label#2':{type:'TEXT',value:'Core default'}};
    },
  });
  h.page.children.push(sibling);
  h.page.selection.push(sibling);
  const action=(snapshot,id)=>snapshot.originalPayload.visibleViews.themization.find(row=>row.nodeId===id).actions[0].id;
  const before=await h.run();
  assert(await h.ui.action(action(before,h.instance.id)));
  await until(()=>!h.ui.busy());
  const recheck=h.ui.snapshot();
  assert.equal(recheck.sourceChange?.reason,paired?'swap-branch-unobserved':'outside-observation');
  assert.equal(recheck.originalPayload.mutationAvailable,paired);
  assert.equal(await h.ui.action(action(recheck,sibling.id)),paired);
  if(paired)await until(()=>!h.ui.busy());
  assert.equal(siblingMain.key,paired?targetKey:legacyKey);
  assert.equal(Object.values(sibling.componentProperties)[0].value,'Example label');
});

for(const scenario of ['owned','unknown','foreign','topology'])test('verified rollback scopes a late rendered-layer notification: '+scenario,async t=>{
  let captures=0,renderedId;
  const h=fixture(t,{index(){
    if(++captures===2){
      const id=scenario==='unknown'?renderedId+';9:99':renderedId;
      const node=scenario==='foreign'?{id,type:'TEXT',parent:sibling}:undefined;
      h.observeChange({nodeChanges:[{id,node,type:'PROPERTY_CHANGE',properties:scenario==='topology'?['children']:['visible','fills']}]});
    }
    return getFixtureIndex();
  }});
  const pair=corpButtonFixture(h,'lose-icon');
  renderedId='I'+h.instance.id+';16:11394;448:39853';
  const swap=h.instance.swapComponent;
  h.instance.swapComponent=function(target){
    swap.call(this,target);
    this.children[0].children[0].children[0].id=renderedId;
  };
  let siblingMain=pair.source;
  const sibling=Object.assign({},h.instance,{
    id:'3:1',children:[],componentProperties:{'Label#1':{type:'TEXT',value:'Example label'}},
    getMainComponentAsync:async()=>siblingMain,
    swapComponent(next){
      siblingMain=next;
      this.componentProperties={'Label#2':{type:'TEXT',value:'Core default'}};
    },
    setProperties(updates){for(const [key,value] of Object.entries(updates))this.componentProperties[key].value=value;},
  });
  h.page.children.push(sibling);
  h.page.selection.push(sibling);
  const action=(snapshot,id)=>snapshot.originalPayload.visibleViews.themization.find(row=>row.nodeId===id).actions[0].id;
  const first=await h.run();
  assert.equal(await h.ui.action(action(first,h.instance.id)),false);
  await until(()=>!h.ui.busy());
  assert.equal(pair.stats().undos,1);
  assert.equal((await h.instance.getMainComponentAsync()).key,legacyKey);

  const recheck=h.ui.snapshot();
  const scoped=scenario==='owned';
  assert.equal(recheck.sourceChange?.reason,scoped?'swap-branch-unobserved':'outside-observation');
  assert.equal(recheck.originalPayload.mutationAvailable,scoped);
  const other=action(recheck,sibling.id);
  assert.equal(recheck.staleActionIds?.includes(other)??false,false);
  assert.equal(await h.ui.action(other),scoped);
  if(scoped)await until(()=>!h.ui.busy());
  assert.equal(siblingMain.key,scoped?targetKey:legacyKey);
  assert.equal(Object.values(sibling.componentProperties)[0].value,'Example label');
});

for(const scenario of ['owned','unpaired','foreign','topology'])test('four consecutive Corporate swaps check the text notification: '+scenario,async t=>{
  let captures=0;
  const roots=[];
  const h=fixture(t,{index(){
    const root=roots[++captures-2];
    if(root&&captures<=4){
      const prefix='I'+root.id+';';
      const changes=[
        {type:'PROPERTY_CHANGE',node:root,id:root.id,properties:['mainComponent','name']},
        {type:'PROPERTY_CHANGE',id:prefix+'9:1395;34461:40382',properties:['name','width','height']},
      ];
      if(captures===4){
        const textId=prefix+'9:1396;3:4268';
        if(scenario==='unpaired')changes.shift();
        const fields=scenario==='topology'?['children']:['characters','styledTextSegments'];
        const foreign=scenario==='foreign'?{id:textId,type:'TEXT',parent:roots[3]}:undefined;
        changes.push({type:'PROPERTY_CHANGE',id:textId,node:foreign,properties:fields});
        const text=root.children[0];
        changes.push({type:'PROPERTY_CHANGE',id:text.id,node:text,properties:['characters','styledTextSegments']});
      }
      h.observeChange({nodeChanges:changes});
    }
    return getFixtureIndex();
  }});
  Object.assign(h.instance,{width:260,height:56});
  const legacy=await h.instance.getMainComponentAsync();
  roots.push(h.instance);
  for(let i=1;i<4;i++){
    let main=legacy;
    const node=Object.assign({},h.instance,{id:'3:'+i,children:[],getMainComponentAsync:async()=>main,
      swapComponent(next){main=next;this.componentProperties={'Label#2':{type:'TEXT',value:'Core default'}};}
    });
    roots.push(node);h.page.children.push(node);h.page.selection.push(node);
  }
  roots[2].children.push({id:'I'+roots[2].id+';3:4269',type:'TEXT',name:'Label',characters:'Confirmed label',
    visible:true,parent:roots[2],fontName:{family:'Inter',style:'Regular'}});
  const action=(snapshot,id)=>snapshot.originalPayload.visibleViews.themization.find(row=>row.nodeId===id).actions[0].id;
  let result=await h.run();
  for(const node of roots.slice(0,3)){
    assert(await h.ui.action(action(result,node.id)));
    await until(()=>!h.ui.busy());
    result=h.ui.snapshot();
    assert.equal((await node.getMainComponentAsync()).key,targetKey);
  }
  const canContinue=scenario==='owned';
  assert.equal(result.sourceChange?.reason,canContinue?'swap-branch-unobserved':'outside-observation');
  assert.equal(result.originalPayload.mutationAvailable,canContinue);
  assert.equal(await h.ui.action(action(result,roots[3].id)),canContinue);
  if(canContinue)await until(()=>!h.ui.busy());
  assert.equal((await roots[3].getMainComponentAsync()).key,canContinue?targetKey:legacyKey);
  assert.equal(roots[2].children[0].characters,'Confirmed label');
});

for(const scenario of [
  'late swap notification','new notification during verification','removed swap descendant',
  'transient swap descendant','unlinked transient descendant','unproven branch','unpaired rendered descendant','page edit before write',
]){
  test('Corp Button recheck handles '+scenario,async t=>{
    let indexCalls=0,notified=false,reads=0;
    const swapBranch=['removed swap descendant','transient swap descendant','unlinked transient descendant','page edit before write'].includes(scenario);
    const unproven=['unproven branch','unpaired rendered descendant'].includes(scenario);
    const h=fixture(t,{index(){
      if(++indexCalls===2){
        notified=true;
        const [left,,right]=h.instance.children;
        const changes=[
          {type:'PROPERTY_CHANGE',node:h.instance,id:h.instance.id,properties:['mainComponent','width','height','componentProperties']},
          ...[left.children[0],right.children[0]].map(node=>({type:'PROPERTY_CHANGE',node,id:node.id,properties:['componentProperties']})),
        ];
        if(scenario==='unpaired rendered descendant')changes.shift();
        if(swapBranch||unproven){
          const id=scenario==='removed swap descendant'?oldGlyph.id:scenario==='unproven branch'?'I99:2;57:123':'I'+h.instance.id+';57:123';
          const node=scenario==='unlinked transient descendant'?{id,parent:null,removed:false}:undefined;
          changes.splice(1,0,{type:'PROPERTY_CHANGE',id,node,properties:['componentProperties']});
        }
        h.observeChange({nodeChanges:changes});
      }
      return getFixtureIndex();
    }});
    const swap=corpButtonFixture(h,'keep');
    const oldGlyph=h.instance.children[0].children[0].children[0];
    oldGlyph.id='removed-old-icon';
    const theme={id:'theme',key:'theme-key',name:'Theme',remote:true,modes:[{modeId:'promo',name:'Promo'},{modeId:'corp',name:'Corp'}]};
    const font={id:'font',key:'font-key',name:'Font',remote:true,modes:[{modeId:'system',name:'System (SF)'},{modeId:'alfa',name:'AlfaSans'}]};
    h.page.explicitVariableModes={theme:'promo',font:'system'};
    let modeWrites=0;
    h.page.setExplicitVariableModeForCollection=(collection,mode)=>{modeWrites++;h.page.explicitVariableModes[collection.id]=mode;};
    h.figma.variables.getVariableCollectionByIdAsync=async id=>[theme,font].find(collection=>collection.id===id)??null;
    const getMain=h.instance.getMainComponentAsync;
    h.instance.getMainComponentAsync=async()=>{
      const main=await getMain();
      if(notified&&++reads===2&&scenario==='new notification during verification'){
        h.observeChange({nodeChanges:[{type:'DELETE',id:'unknown-after-read'}]});
      }
      return main;
    };
    const before=await h.run();
    const card=before.originalPayload.visibleViews.themization[0];
    assert(await h.ui.action(card.actions[0].id));
    await until(()=>!h.ui.busy());
    const recheck=h.ui.snapshot();
    assert.match(recheck.runId,/^v3-recheck-/);
    const recheckReads=reads;
    assert.equal((await swap.read()).key,targetKey);
    const action=(report,id)=>report.originalPayload.baseChecks.find(check=>check.id===id).actions[0];
    assert.equal(action(recheck,'theme').label,'Выбрать Corp');
    assert.equal(action(recheck,'font').label,'Выбрать Alfa Sans');
    if(unproven||scenario==='new notification during verification'){
      assert.equal(recheck.sourceChange?.reason,unproven?'outside-observation':'topology-notification');
      assert.equal(recheck.originalPayload.mutationAvailable,false);
      assert.equal(await h.ui.action(action(recheck,'theme').id),false);
      assert.equal(modeWrites,0);
      return;
    }
    assert.equal(recheck.sourceChange?.reason,swapBranch?'swap-branch-unobserved':undefined);
    assert(recheck.originalPayload.mutationAvailable);
    assert.equal(recheckReads,2,'only the notified instance receives an identity reread');
    assert(!recheck.staleActionIds?.includes(action(recheck,'theme').id));
    assert(!recheck.staleActionIds?.includes(action(recheck,'font').id));
    if(scenario==='page edit before write'){
      const collection=h.figma.variables.getVariableCollectionByIdAsync;
      h.figma.variables.getVariableCollectionByIdAsync=async id=>{
        h.page.explicitVariableModes.font='alfa';
        return collection(id);
      };
      assert.equal(await h.ui.action(action(recheck,'theme').id),false);
      assert.equal(modeWrites,0);
      assert.equal(h.page.explicitVariableModes.theme,'promo');
      return;
    }
    assert(await h.ui.action(action(recheck,'theme').id));
    await until(()=>!h.ui.busy());
    assert(await h.ui.action(action(h.ui.snapshot(),'font').id));
    await until(()=>!h.ui.busy());
    assert.deepEqual(h.page.explicitVariableModes,{theme:'corp',font:'alfa'});
    assert.equal(modeWrites,2);
    assert.deepEqual(h.calls,[]);
  });
}

for(const mode of ['preserve style','rollback verified','rollback unverified','style readback mismatch']){
  test('nested Corp button '+mode,async t=>{
    const ownerId='10:1',buttonId='I'+ownerId+';20:1',labelId=buttonId+';20:2';
    let reads=0,styleWrites=0,pageWrites=0;
    const h=fixture(t,{index(){
      if(++reads===2)h.observeChange({nodeChanges:[
        {type:'PROPERTY_CHANGE',node:h.instance,id:buttonId,properties:mode==='preserve style'?['mainComponent','width','height']:['width','height']},
        {type:'PROPERTY_CHANGE',id:labelId,properties:['textStyleId']},
        {type:'PROPERTY_CHANGE',node:owner,id:ownerId,properties:['textStyleId']},
        {type:'PROPERTY_CHANGE',id:buttonId+';22:4',properties:['componentProperties']},
        {type:'PROPERTY_CHANGE',id:buttonId+';22:5',properties:['textStyleId']},
      ]});
      return getFixtureIndex();
    }});
    const pair=corpButtonFixture(h,'keep');
    h.instance.id=buttonId;
    const ownerMain={id:'11:1',type:'COMPONENT',key:externalKey,remote:true,name:'TitleView',parent:null};
    const owner={id:ownerId,type:'INSTANCE',name:'TitleView',parent:h.page,visible:true,children:[h.instance],componentProperties:{},
      overrides:[{id:labelId,overriddenFields:['textStyleId']}],getMainComponentAsync:async()=>ownerMain,
      findOne(predicate){
        const pending=Array.from(this.children);
        for(const candidate of pending){if(predicate(candidate))return candidate;pending.push(...candidate.children||[]);}
        return null;
      },
    };
    h.instance.parent=owner;h.page.children=[owner];h.page.selection=[owner];
    h.figma.getNodeByIdAsync=async id=>id===ownerId?owner:null;
    const label=()=>h.instance.children[1].children[0], override='original-style', fontName={family:'Inter',style:'Regular'};
    function style(id){
      const node=label();node.id=labelId;node.textStyleId=id;
      node.getRangeAllFontNames=()=>[fontName];
      node.setTextStyleIdAsync=async value=>{
        if(mode==='style readback mismatch')return;
        if(mode!=='preserve style')throw Error('This property cannot be overriden on an instance, private fixture detail');
        styleWrites++;node.textStyleId=value;
      };
    }
    style(override);
    const swap=h.instance.swapComponent;
    h.instance.swapComponent=function(target){swap.call(this,target);style('core-default');};
    const undo=h.figma.triggerUndo;
    h.figma.triggerUndo=()=>{undo();style(mode==='rollback unverified'?'not-restored':override);};
    h.figma.getStyleByIdAsync=async id=>id===override?{id,type:'TEXT',fontName}:null;
    h.figma.loadFontAsync=async()=>{};
    const theme={id:'theme',key:'theme-key',name:'Theme',remote:true,modes:[{modeId:'promo',name:'Promo'},{modeId:'corp',name:'Corp'}]};
    const font={id:'font',key:'font-key',name:'Font',remote:true,modes:[{modeId:'system',name:'System (SF)'},{modeId:'alfa',name:'AlfaSans'}]};
    h.page.explicitVariableModes={theme:'promo',font:'system'};
    h.page.setExplicitVariableModeForCollection=(collection,mode)=>{pageWrites++;h.page.explicitVariableModes[collection.id]=mode;};
    h.figma.variables.getVariableCollectionByIdAsync=async id=>[theme,font].find(collection=>collection.id===id)??null;
    const initial=await h.run();
    const first=initial.originalPayload.visibleViews.themization.find(item=>item.nodeId===buttonId);
    assert(first?.actions.length);
    const succeeded=mode==='preserve style';
    assert.equal(await h.ui.action(first.actions[0].id),succeeded);
    await until(()=>!h.ui.busy());
    const recheck=h.ui.snapshot();
    assert.match(recheck.runId,/^v3-recheck-/);
    assert.equal((await pair.read()).key,succeeded?targetKey:legacyKey);
    assert.equal(label().textStyleId,mode==='rollback unverified'?'not-restored':override);
    assert.equal(styleWrites,succeeded?1:0);
    assert.equal(recheck.originalPayload.mutationAvailable,mode!=='rollback unverified');
    if(!succeeded){
      const op=recheck.trace.sessions.find(item=>item.requestId!==item.runId);
      const failure=op.native.events.find(e=>e.event==='component-swap-failed');
      assert.equal(failure.stage,mode==='style readback mismatch'?'verify-overrides':'restore-overrides');
      assert.deepEqual(failure.fields,['textStyleId']);
      assert.equal(failure.nodeId,labelId);
      assert.equal(failure.outcome,mode==='rollback unverified'?'unverified':'restored');
      assert.equal(failure.callsite,mode==='style readback mismatch'?'snapshot-readback':'set-text-style');
      assert.equal(failure.reason,mode==='style readback mismatch'?'readback-mismatch':'override-not-editable');
      assert.deepEqual(op.native.firstFailure,failure);
      const rollback=op.native.events.find(event=>event.event==='component-swap-rollback-failed');
      if(mode==='rollback unverified'){
        assert.equal(rollback.nodeId,labelId);
        assert.equal(rollback.callsite,'snapshot-readback');
        assert.deepEqual(rollback.fields,['textStyleId']);
      }else{
        assert.equal(rollback,undefined);
        assert(op.native.events.some(event=>event.event==='operation-phase-end'&&event.stage==='verify-rollback'&&event.outcome==='success'));
      }
      assert.doesNotMatch(JSON.stringify(op.native),/private fixture detail|original-style|core-default/);
      assert.equal(recheck.operation.status,'error');
      assert.match(recheck.operation.message,mode==='rollback unverified'?/Проверь слой в Figma/:/Исходный компонент восстановлен/);
    }
    const action=(report,id)=>report.originalPayload.baseChecks.find(check=>check.id===id).actions[0].id;
    if(mode==='rollback unverified'){
      assert.equal(pageWrites,0);
      assert.equal(await h.ui.action(action(recheck,'theme')),false);
      return;
    }
    assert(!recheck.staleActionIds?.includes(action(recheck,'theme')));
    assert(await h.ui.action(action(recheck,'theme')));
    await until(()=>!h.ui.busy());
    assert(await h.ui.action(action(h.ui.snapshot(),'font')));
    await until(()=>!h.ui.busy());
    assert.deepEqual(h.page.explicitVariableModes,{theme:'corp',font:'alfa'});
    assert.equal(pageWrites,2);
  });
}

test('a late proven swap descendant invalidates only dependencies in its button',async t=>{
  const h=fixture(t,{key:targetKey});
  const sibling=Object.assign({},h.instance,{id:'1:3',name:'Other'});
  const label={id:'label',name:'Label',type:'TEXT',characters:'Continue',visible:true,parent:h.instance};
  h.instance.children=[label];
  h.page.children.push(sibling);
  const observation=createV3SourceObservation('components',{
    rootId:h.instance.id,targetKey,descendantIds:new Set(['removed-override']),
  });
  const guard=()=>{};
  await observation.beginTraversal([h.instance,sibling],guard);
  await observation.snapshot.prepareNodes([h.instance,label,sibling]);
  assert.deepEqual(await observation.finishCapture(guard),new Map());

  const oldChild={type:'PROPERTY_CHANGE',id:'removed-override',properties:['componentProperties']};
  const impact=await observation.impacts({nodeChanges:[oldChild]});
  assert.equal(impact.get(h.instance.id),null);
  assert.equal(observation.dependencies([label.id], 'text').affectedBy(impact).nodeId,h.instance.id);
  assert.equal(observation.dependencies([sibling.id]).affectedBy(impact),null);
  assert.equal(observation.dependencies([],undefined,h.page).affectedBy(impact),null);

  const liveChild={id:'uncaptured-live-child',parent:h.instance};
  assert.equal((await observation.impacts({nodeChanges:[Object.assign({},oldChild,{id:liveChild.id,node:liveChild})]})).get(h.instance.id),null);
  assert.equal(await observation.impacts({nodeChanges:[Object.assign({},oldChild,{node:{parent:sibling}})]}),null);
  assert.equal(await observation.impacts({nodeChanges:[Object.assign({},oldChild,{type:'DELETE'})]}),null);
});

for(const unreadable of [false,true]){
  test('offline Design rechecks a queued component identity '+(unreadable?'that Figma cannot read':'that really changed'),async t=>{
    const h=fixture(t);
    let changed=false;
    const getMain=h.instance.getMainComponentAsync;
    const sibling=Object.assign({},h.instance,{id:'1:3',name:'Other'});
    h.page.children.push(sibling);h.page.selection=[h.instance,sibling];
    h.instance.getMainComponentAsync=async()=>{
      if(!changed)return getMain();
      return unreadable?null:Object.assign({},await getMain(),{id:'new-main'});
    };
    let release;
    h.pending.set(legacyKey,new Promise(resolve=>{release=resolve;}));
    const run=h.run();
    await until(()=>h.imports.includes(legacyKey));
    const original=await getMain();
    changed=true;
    h.observeChange({nodeChanges:[{type:'PROPERTY_CHANGE',node:h.instance,id:h.instance.id,properties:['mainComponent']}]});
    release(original);
    const result=await run;
    assert(result.hasAcceptedResult);
    assert(result.originalPayload.offlineCoverage.gaps.includes('capture-source-changed'));
    assert.equal(result.sourceChange.reason,unreadable?'identity-unavailable':'observed-facts-changed');
    assert.deepEqual(result.sourceChange.fields,['mainComponent']);
    assert.equal(result.originalPayload.mutationAvailable,!unreadable);
    if(unreadable)return;
    const findings=result.originalPayload.visibleViews.themization;
    const action=id=>findings.find(row=>row.nodeId===id).actions[0].id;
    assert.deepEqual(result.staleActionIds,[action(h.instance.id)]);
    assert(!result.staleActionIds.includes(action(sibling.id)));
  });
}

test('addressed conflicts and missing sources produce UNKNOWN only where evidence is incomplete',async t=>{
  const full=getFixtureIndex();
  const [ambiguous]=Object.entries(embedded.payload.components.rows).find(([,row])=>row.type==='ambiguous');
  assert.equal(full.find(ambiguous).state,'unknown');
  assert.equal(full.find(externalKey).state,'outside');
  const manifest=structuredClone(embedded.payload.manifest);
  delete manifest.coverage.MobileWeb;
  const partial=createOfflineAuditIndex(Object.assign({},embedded.payload,{manifest}),embedded.dataId);
  assert.equal(partial.find(externalKey).state,'unknown');
  assert.equal(partial.find(legacyKey).state,'found');
  const h=fixture(t,{key:externalKey,index:()=>partial}),result=await h.run();
  assert(result.hasAcceptedResult,result.lastAttempt?.error);
  assert.equal(result.originalPayload.visibleViews.local.length,0);
  assert.equal(result.originalPayload.visibleViews.relevance.unknown[0].componentKey,externalKey);
  assert.equal(buildV3Groups(result.originalPayload).incomplete,true);
});

test('an individually deprecated token is detected in a current collection',async t=>{
  const collections=embedded.payload.tokenCatalogs.flatMap(catalog=>catalog.collections);
  const collection=collections.find(row=>row.name==='Interface Dynamic');
  const variable=collection.variables.find(row=>embedded.payload.resources.tokens[row.key]?.status==='active');
  assert(variable);
  const {resources}=embedded.payload;
  const tokens=Object.assign({},resources.tokens,{[variable.key]:{status:'deprecated',closed:false}});
  const index=createOfflineAuditIndex(Object.assign({},embedded.payload,{resources:Object.assign({},resources,{tokens})}),embedded.dataId);
  const h=fixture(t,{index:()=>index});
  h.instance.boundVariables={fills:[{type:'VARIABLE_ALIAS',id:variable.id}]};
  const result=await h.run();
  assert(result.hasAcceptedResult,result.lastAttempt?.error);
  assert(result.originalPayload.visibleViews.deprecatedStyles.some(row=>row.token&&row.styleKey===variable.key));
  assert.deepEqual(h.calls,[]);
});

test('Design returns paint previews for raw and local findings without changing binding actions',async t=>{
 const payload=structuredClone(embedded.payload),collection=payload.tokenCatalogs[0].collections[0],token=collection.variables[0];
 const red={r:1,g:0,b:0},blue={r:0,g:0,b:1,a:.5};
 Object.assign(collection,{id:'VariableCollectionId:2:1',defaultModeId:'light',modes:[{modeId:'light'},{modeId:'dark'}]});
 token.actualValuesByMode={light:[red],dark:[blue]};
 const index=createOfflineAuditIndex(payload,embedded.dataId);
 const h=fixture(t,{index:()=>index});
 const rect=(id,props)=>Object.assign({id,type:'RECTANGLE',name:id,visible:true,parent:h.page,
  resolvedVariableModes:{[collection.id]:'dark'}},props);
 const raw=rect('1:3',{fills:[{type:'SOLID',color:red}]});
 const local=rect('1:4',{strokes:[{type:'SOLID',color:red}],strokeStyleId:'local-style'});
 const gradient=rect('1:5',{fills:[{type:'GRADIENT_LINEAR'}]});
 h.figma.getStyleByIdAsync=async()=>({key:'local-style-key',name:'Local stroke'});
 h.page.children=[raw,local,gradient];h.page.selection=[raw,local,gradient];
 const saved=await h.run();
 assert(saved.hasAcceptedResult,saved.lastAttempt?.error);
 const entries=saved.originalPayload.visibleViews.customStyles;
 for(const [node,field,type] of [[raw,'fill','raw-value'],[local,'stroke','style']]){
  const finding=entries.find(entry=>entry.id===node.id);
  assert.equal(finding.reason,field);
  assert.equal(finding.resource.type,type);
  assert.equal(finding.actualColor,'#ff0000ff');
  assert.deepEqual(finding.actions.map(action=>[action.kind,action.targetName,action.targetColor]),[['bind-variable',token.name,'#0000ff80']]);
  assert.match(finding.actions[0].id,/^finding-action:/);
 }
 assert.equal(entries.find(entry=>entry.id===gradient.id).actualColor,undefined);
 assert.deepEqual(h.calls,[]);
});

test('Design fixes one confirmed color field without rerunning or rewriting the accepted audit',async t=>{
 const payload=structuredClone(embedded.payload),collection=payload.tokenCatalogs[0].collections[0];
 const migration=require('../src/v3-audit/remediation/blue-tint-migration.json');
 const link='182feecc4124025888d1b3a12e64b2fff6dfd481', opaque='e4ba6dbc4798f1b6feac19a65dea6f835e139f2f', inverted='a5c552b018c9ee0c261e1c445eb393b20a47fca1';
 const linkToken=migration.styles[link][0].key, active=migration.styles[inverted].find(({role})=>role==='component').key;
 const unavailable=migration.styles[inverted].find(({role})=>role==='modal').key;
 const oldColor={r:0.11,g:0.11,b:0.12}, dark={r:0,g:0,b:0.5};
 Object.assign(collection,{id:'VariableCollectionId:2:1',defaultModeId:'light',modes:[{modeId:'light'},{modeId:'dark'}]});
 for(const key of [linkToken,active,unavailable]){
  collection.variables.push({key,name:migration.tokens[key].name,resolvedType:'COLOR',actualValuesByMode:{light:[oldColor],dark:[dark]}});
  payload.resources.tokens[key]={status:key===unavailable?'deprecated':'active',closed:false};
 }
 for(const key of [link,opaque,inverted]){
  payload.resources.styles[key]={status:'deprecated',closed:false};
  payload.styleCatalogs[0].styles.push({key, name:key, type:'paint'});
 }
 const h=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)});
 const ids=new Map([[link,'legacyLink'],[opaque,'legacyOpaque'],[inverted,'legacyInverted']]);
 h.figma.getStyleByIdAsync=async id=>({key:[...ids].find(([,value])=>value===id)?.[0],name:id});
 const raw=()=>[{type:'SOLID',color:oldColor}];
 const node=(id,key,field)=>({id,type:'RECTANGLE',name:id,parent:h.page,visible:true,opacity:1,
  resolvedVariableModes:{[collection.id]:'dark'},[field+'StyleId']:ids.get(key),[field==='fill'?'fills':'strokes']:raw()});
 const fill=node('1:3',link,'fill'),stroke=node('1:4',inverted,'stroke'),noReplacement=node('1:5',opaque,'fill');
 stroke.fills=raw();stroke.fillStyleId=ids.get(link);
 const multiple=node('1:6',link,'fill');multiple.fills=raw().concat(raw());
 const rawLayer=node('1:7',null,'fill');
 h.page.children=[fill,stroke,noReplacement,multiple,rawLayer];h.page.selection=h.page.children;
 const imported=[];
 h.figma.variables.importVariableByKeyAsync=async key=>{imported.push(key);return{key,id:'VariableID:'+key,resolvedType:'COLOR'};};
 h.figma.variables.setBoundVariableForPaint=(paint,property,variable)=>Object.assign({},paint,{boundVariables:{[property]:{type:'VARIABLE_ALIAS',id:variable.id}}});
 let afterPaintWrite=false,peerReads=0;
 const peerPaints=noReplacement.fills;
 Object.defineProperty(noReplacement,'fills',{get:()=>{if(afterPaintWrite)peerReads++;return peerPaints;}});
 let strokes=stroke.strokes;
 Object.defineProperty(stroke,'strokes',{get:()=>strokes,set:value=>{
  strokes=value;stroke.strokeStyleId='';afterPaintWrite=true;
  h.observeChange({nodeChanges:[{id:stroke.id,type:'PROPERTY_CHANGE',properties:['strokes','strokeStyleId']}]});
 }});
 let fills=stroke.fills;
 Object.defineProperty(stroke,'fills',{get:()=>fills,set:value=>{fills=value;stroke.fillStyleId='';}});
 const result=await h.run();
 assert(result.hasAcceptedResult,result.lastAttempt?.error);
 const styles=result.originalPayload.visibleViews.deprecatedStyles;
 const finding=(id,reason='fill')=>styles.find(row=>row.id===id&&row.reason===reason);
 assert.deepEqual(finding(fill.id).actions.map(a=>[a.kind,a.label,a.targetName,a.targetColor]),[['bind-variable','Заменить','text/info','#000080ff']]);
 assert.deepEqual(finding(stroke.id,'stroke').actions.map(a=>[a.targetGroup,a.targetName]),[['Поверхность компонента','neutral_inverted/100']]);
 for(const skipped of [noReplacement,multiple]) assert.equal(finding(skipped.id).actions,undefined);
 fill.fillStyleId='changed';
 assert.equal(await h.ui.action(finding(fill.id).actions[0].id),false);
 assert.deepEqual(imported,[]);
 const refused=h.ui.snapshot().trace.sessions.at(-1).native.events.filter(event=>event.event==='operation-phase-end');
 assert.deepEqual(refused.map(({stage,outcome})=>[stage,outcome]),[['source-verification','error']]);
 const refreshed=await h.run();
 const baseline=JSON.stringify(refreshed.originalPayload);
 const countResults=()=>h.posts.filter(m=>m.type==='v3-audit-result').length;
 const results=countResults(),progress=h.posts.filter(m=>m.type==='v3-audit-progress').length;
 const actionsFor=field=>refreshed.originalPayload.visibleViews.deprecatedStyles.find(row=>row.id===stroke.id&&row.reason===field).actions;
 const visible=()=>{const state=h.ui.getState();return buildV3Groups(state.result,{},state).groups[0].categories.find(c=>c.id==='deprecatedStyles').entries;};
 const strokeAction=actionsFor('stroke')[0];
 assert.equal(await h.ui.action(strokeAction.id),true);
 assert.deepEqual(imported,[active]);
 const operation=h.ui.snapshot().trace.sessions.at(-1).native.events;
 const phases=operation.filter(event=>event.event==='operation-phase-end');
 assert.deepEqual(phases.map(({stage,outcome})=>[stage,outcome]),[['source-verification','success'],['token-import','success'],['source-verification-before-write','success']]);
 assert(phases.every(({durationMs,sequence})=>durationMs>=0&&sequence<operation.find(event=>event.event==='mutation-start').sequence));
 assert.equal(stroke.strokes[0].boundVariables.color.id,'VariableID:'+active);
 assert.equal(h.ui.busy(),false);
 assert.equal(peerReads,0);
 afterPaintWrite=false;
 assert(!visible().some(row=>row.item.id===stroke.id&&row.item.reason==='stroke'));
 assert(visible().some(row=>row.item.id===stroke.id&&row.item.reason==='fill'));
 assert(visible().some(row=>row.item.id===noReplacement.id));
 assert.equal(await h.ui.action(strokeAction.id),false);
 assert.equal(await h.ui.action(actionsFor('fill')[0].id),true);
 assert.deepEqual(imported,[active,linkToken]);
 assert(!visible().some(row=>row.item.id===stroke.id));
 const rawAction=refreshed.originalPayload.visibleViews.customStyles.find(row=>row.id===rawLayer.id).actions.find(action=>action.kind==='bind-variable');
 assert.equal(await h.ui.action(rawAction.id),true);
 const state=h.ui.getState();
 assert(!buildV3Groups(state.result,{},state).groups[0].categories.find(c=>c.id==='detachedStyles').entries.some(row=>row.item.id===rawLayer.id));
 const after=h.ui.snapshot();
 assert.equal(after.runId,refreshed.runId);
 assert.equal(after.stale,false);
 assert.equal(JSON.stringify(after.originalPayload),baseline);
 assert.deepEqual(after.paintFixes,[{nodeId:stroke.id,field:'stroke'},{nodeId:stroke.id,field:'fill'},{nodeId:rawLayer.id,field:'fill'}]);
 assert.equal(countResults(),results);
 assert.equal(h.posts.filter(m=>m.type==='v3-audit-progress').length,progress);
 assert.deepEqual(h.calls,[]);
});

for(const external of [false,true])test('Color binding keeps original findings and skips full recheck when '+(external?'another layer changed':'the binding cannot be confirmed'),async t=>{
 const payload=structuredClone(embedded.payload),token=payload.tokenCatalogs[0].collections[0].variables[0];
 token.actualValuesByMode={mode:[{r:1,g:0,b:0}]};
 const audit=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)});
 const layer={id:'1:3',type:'RECTANGLE',name:'Цвет',parent:audit.page,visible:true},peer={id:'1:4',type:'RECTANGLE',name:'Соседний слой',parent:audit.page,visible:true,fills:[{type:'SOLID',color:{r:1,g:0,b:0}}]};
 audit.page.children=[layer,peer];audit.page.selection=audit.page.children;
 let current=[{type:'SOLID',color:{r:1,g:0,b:0}}];
 Object.defineProperty(layer,'fills',{get:()=>current,set:value=>{
  if(!external)return;
  current=value;
  peer.fills=[{type:'SOLID',color:{r:0,g:1,b:0}}];
  audit.observeChange({nodeChanges:[{id:peer.id,node:peer,type:'PROPERTY_CHANGE',properties:['fills']}]});
 }});
 audit.figma.variables.importVariableByKeyAsync=async key=>({id:'VariableID:'+key,key,resolvedType:'COLOR'});
 audit.figma.variables.setBoundVariableForPaint=(paint,field,variable)=>Object.assign({},paint,{boundVariables:{[field]:{type:'VARIABLE_ALIAS',id:variable.id}}});
 const first=await audit.run();
 const finding=first.originalPayload.visibleViews.customStyles.find(row=>row.reason==='fill');
 assert(finding?.actions?.some(action=>action.kind==='bind-variable'));
 const target=first.originalPayload.visibleViews.customStyles.find(row=>row.id===layer.id).actions.find(action=>action.kind==='bind-variable');
 const peerAction=first.originalPayload.visibleViews.customStyles.find(row=>row.id===peer.id).actions.find(action=>action.kind==='bind-variable');
 assert.equal(await audit.ui.action(target.id),external);
 const after=audit.ui.snapshot();
 assert.equal(after.stale,!external);
 assert.deepEqual(after.paintFixes,external?[{nodeId:layer.id,field:'fill'}]:undefined);
 assert.deepEqual(after.originalPayload,first.originalPayload);
 assert.equal(audit.posts.filter(m=>m.type==='v3-audit-result').length,1);
 if(external){
  assert.deepEqual(audit.ui.getState().staleActionIds,[peerAction.id]);
  assert.equal(await audit.ui.action(peerAction.id),false);
 }else assert.equal(audit.posts.find(m=>m.type==='v3-audit-operation-error').code,'AUDIT_ACTION_UNCONFIRMED');
});

test('Color binding rechecks only its dependencies and refuses a target edit during token import',async t=>{
 const payload=structuredClone(embedded.payload),token=payload.tokenCatalogs[0].collections[0].variables[0];
 token.actualValuesByMode={mode:[{r:1,g:0,b:0}]};
 const h=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)});
 const layer={id:'1:3',type:'RECTANGLE',name:'Color',parent:h.instance,visible:true,fills:[{type:'SOLID',color:{r:1,g:0,b:0}}]};
 const second=Object.assign({},layer,{id:'1:4',name:'Other color'});
 const outside=Object.assign({},layer,{id:'1:5',parent:h.page,name:'Outside'});
 h.instance.children=[layer,second];h.page.children.push(outside);
 const first=await h.run();
 const actionFor=id=>first.originalPayload.visibleViews.customStyles.find(row=>row.id===id).actions.find(action=>action.kind==='bind-variable');
 h.observeChange({nodeChanges:[{id:h.instance.id,node:h.instance,type:'PROPERTY_CHANGE',properties:['opacity']}]});
 outside.name='Outside edit';
 h.observeChange({nodeChanges:[{id:outside.id,node:outside,type:'PROPERTY_CHANGE',properties:['name']}]});
 h.figma.variables.setBoundVariableForPaint=(paint,field,variable)=>Object.assign({},paint,{boundVariables:{[field]:{id:variable.id}}});
 h.figma.variables.importVariableByKeyAsync=async key=>{
  layer.fills=[{type:'SOLID',color:{r:0,g:1,b:0}}];
  return {key,id:'VariableID:'+key,resolvedType:'COLOR'};
 };
 assert.equal(await h.ui.action(actionFor(layer.id).id),false);
 assert.deepEqual(layer.fills[0].color,{r:0,g:1,b:0});
 assert.equal(h.ui.getState().stale,false);
 assert(h.ui.getState().staleActionIds.includes(actionFor(layer.id).id));
 h.figma.variables.importVariableByKeyAsync=async key=>({key,id:'VariableID:'+key,resolvedType:'COLOR'});
 assert.equal(await h.ui.action(actionFor(second.id).id),true);
 assert.equal(second.fills[0].boundVariables.color.id,'VariableID:'+token.key);
});

test('an edited root paint does not disable the page Theme action',async t=>{
 const h=fixture(t);
 const theme={id:'theme',key:'theme-key',name:'Theme',remote:true,modes:[{modeId:'old',name:'Promo'},{modeId:'corp',name:'Corp'}]};
 h.page.explicitVariableModes={theme:'old'};
 h.page.setExplicitVariableModeForCollection=(collection,mode)=>{h.page.explicitVariableModes[collection.id]=mode;};
 h.figma.variables.getVariableCollectionByIdAsync=async id=>id===theme.id?theme:null;
 h.instance.fills=[{type:'SOLID',color:{r:1,g:0,b:0}}];
 const report=await h.run();
 const action=report.originalPayload.baseChecks.find(check=>check.id==='theme').actions[0];
 h.instance.fills=[{type:'SOLID',color:{r:0,g:1,b:0}}];
 h.observeChange({nodeChanges:[{id:h.instance.id,node:h.instance,type:'PROPERTY_CHANGE',properties:['fills']}]});
 assert(await h.ui.action(action.id));
 assert.deepEqual(h.page.explicitVariableModes,{theme:'corp'});
 await until(()=>!h.ui.busy());
});

for(const change of [
 'paint only','another field','opposite paint','another layer','another layer before write','removed foreign row',
 'unreadable overrides','malformed fields','duplicate row','missing collection',
]){
 test('Instance binding checks override metadata for '+change,async t=>{
  const payload=structuredClone(embedded.payload),token=payload.tokenCatalogs[0].collections[0].variables[0];
  const color={r:1,g:0,b:0};
  token.actualValuesByMode={mode:[{...color,a:1}]};
  const h=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)});
  const ownId='I1:2;2:1',otherId='I1:2;2:2';
  const override=(id,...overriddenFields)=>({id,overriddenFields});
  const button=Object.assign({},h.instance,{id:ownId,name:'Button',parent:h.instance,children:[],fillStyleId:'',strokeStyleId:'',
   resolvedVariableModes:{theme:'corp'},explicitVariableModes:{},
   overrides:[override(otherId,'height','opacity'),override(ownId,'opacity','fillStyleId')]});
  h.instance.children=[button];
  for(const field of ['fills','strokes']){
   let value=[{type:'SOLID',color}];
   Object.defineProperty(button,field,{get:()=>value,set:next=>{
    value=next;
    const oldFields=field==='fills'?[]:['fills'];
    const ownFields=oldFields.concat(field,'opacity','boundVariables');
    if(change==='another field')ownFields.push('height');
    if(change==='opposite paint')ownFields.push('strokes');
    const otherFields=change==='another layer'||change==='another layer before write'?['opacity','height','fills']:['opacity','height'];
    button.overrides=[override(ownId,...ownFields),override(otherId,...otherFields)];
    if(change==='removed foreign row')button.overrides.pop();
    if(change==='unreadable overrides')button.overrides=null;
    if(change==='malformed fields')button.overrides[0].overriddenFields=null;
    if(change==='duplicate row')button.overrides.push(override(ownId,field));
    if(change==='paint only'&&field==='fills')button.resolvedVariableModes={theme:'corp',colors:'light'};
    h.observeChange({nodeChanges:[{id:ownId,node:button,type:'PROPERTY_CHANGE',properties:[field,'overrides','resolvedVariableModes']}]});
   }});
  }
  h.figma.variables.importVariableByKeyAsync=async key=>{
   if(change==='another layer before write')button.overrides[0].overriddenFields.push('fills');
   return {key,id:'VariableID:'+key,resolvedType:'COLOR',variableCollectionId:change==='missing collection'?null:'colors'};
  };
  h.figma.variables.setBoundVariableForPaint=(paint,field,variable)=>Object.assign({},paint,{boundVariables:{[field]:{type:'VARIABLE_ALIAS',id:variable.id}}});
  const run=await h.run();
  assert(run.hasAcceptedResult,run.lastAttempt?.error);
  const action=field=>run.originalPayload.visibleViews.customStyles.find(row=>row.id===ownId&&row.reason===field)?.actions.find(item=>item.kind==='bind-variable');
  assert(action('fill'));
  const applied=await h.ui.action(action('fill').id);
  const after=h.ui.snapshot();
  assert.equal(applied,change==='paint only',after.trace.sessions.at(-1).native.firstFailure?.fields?.join(', '));
  assert.deepEqual(after.originalPayload,run.originalPayload);
  assert.equal(after.runId,run.runId);
  assert.equal(after.stale,change!=='paint only');
  assert.equal(h.posts.filter(m=>m.type==='v3-audit-result').length,1);
  if(change==='paint only'){
   assert.deepEqual(after.paintFixes,[{nodeId:ownId,field:'fill'}]);
   assert.equal(button.fills[0].boundVariables.color.id,'VariableID:'+token.key);
   assert.equal(await h.ui.action(action('stroke').id),true);
   assert.deepEqual(h.ui.snapshot().paintFixes,[{nodeId:ownId,field:'fill'},{nodeId:ownId,field:'stroke'}]);
  }else{
   assert.equal(after.paintFixes,undefined);
   const failure=after.trace.sessions.at(-1).native.firstFailure;
   assert.equal(failure.code,'AUDIT_SOURCE_CHANGED');
   assert.deepEqual(failure.fields,['overrides']);
  }
 });
}

for(const scenario of [
 'derived changes','layout binding only','text edited','style edited','font size after auditing','explicit mode',
 'typography binding edited','visibility binding edited','unknown binding edited','range typography edited',
 'OpenType notification','font size during import','font size during font loading','page changed during font loading',
]){
 test('Typography binding after a parent color token write handles '+scenario,async t=>{
  const payload=structuredClone(embedded.payload);
  const token=payload.tokenCatalogs[0].collections[0].variables[0],styleKey='7'.repeat(40);
  const color={r:1,g:0,b:0},fontName={family:'Inter',style:'Regular'};
  const lineHeight={unit:'PIXELS',value:20};
  token.actualValuesByMode={mode:[{...color,a:1}]};
  payload.resources.styles[styleKey]={status:'active',closed:false};
  payload.styleCatalogs[0].styles.push({key:styleKey,type:'text',name:'15/20',group:'Paragraph',
   value:{kind:'text',data:{fontName:'Inter Regular',fontSize:15,lineHeight:'20'}}});
  const h=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)});
  const button=h.instance;
  Object.assign(button,{name:'Button',fillStyleId:'',fills:[{type:'SOLID',color}],explicitVariableModes:{},resolvedVariableModes:{theme:'corp'}});
  const label={id:'I1:2;2:3',type:'TEXT',parent:button,visible:true,name:'Label',width:95,height:20,characters:'Example label',
   fills:[],boundVariables:{},fillStyleId:'',textStyleId:'',fontName,fontSize:15,lineHeight,openTypeFeatures:{},textCase:'ORIGINAL',textDecoration:'NONE',
   explicitVariableModes:{},resolvedVariableModes:{theme:'corp'},
   getStyledTextSegments(fields){
    return [Object.assign({start:0,end:this.characters.length},Object.fromEntries(fields.map(field=>[field,this[field]])))];
   },
   getRangeAllFontNames(){return [this.fontName];},
   async setTextStyleIdAsync(id){this.textStyleId=id;},
  };
  button.children=[label];
  if(scenario==='layout binding only')label.boundVariables={width:{type:'VARIABLE_ALIAS',id:'old-width'},height:{type:'VARIABLE_ALIAS',id:'old-height'}};
  const getNode=h.figma.getNodeByIdAsync;
  h.figma.getNodeByIdAsync=async id=>id===label.id?label:getNode(id);
  const style={id:'S:'+styleKey+',',key:styleKey,type:'TEXT',name:'15/20',fontName,fontSize:15,lineHeight,textCase:'ORIGINAL',textDecoration:'NONE'};
  h.figma.importStyleByKeyAsync=async key=>{
   assert.equal(key,styleKey);
   if(scenario==='font size during import')label.fontSize=16;
   return style;
  };
  h.figma.variables.importVariableByKeyAsync=async key=>({key,id:'VariableID:'+key,resolvedType:'COLOR',variableCollectionId:'colors'});
  h.figma.variables.setBoundVariableForPaint=(paint,field,variable)=>Object.assign({},paint,{boundVariables:{[field]:{type:'VARIABLE_ALIAS',id:variable.id}}});
  h.figma.loadFontAsync=async()=>{
   if(scenario==='font size during font loading')label.fontSize=16;
   if(scenario==='page changed during font loading')h.figma.currentPage={id:'2:2',type:'PAGE',children:[],selection:[]};
  };
  const run=await h.run();
  assert(run.hasAcceptedResult,run.lastAttempt?.error);
  const findings=run.originalPayload.visibleViews.customStyles;
  const paint=findings.find(row=>row.id===button.id&&row.reason==='fill')?.actions.find(item=>item.kind==='bind-variable');
  const typography=findings.find(row=>row.id===label.id&&row.reason==='typography')?.actions?.find(item=>item.kind==='bind-style');
  assert(paint&&typography);
  assert(await h.ui.action(paint.id));
  assert.equal(button.fills[0].boundVariables.color.id,'VariableID:'+token.key);

  if(scenario==='layout binding only'){
   label.boundVariables={width:{type:'VARIABLE_ALIAS',id:'new-width'},height:{type:'VARIABLE_ALIAS',id:'new-height'}};
   h.observeChange({nodeChanges:[{id:label.id,node:label,type:'PROPERTY_CHANGE',properties:['boundVariables']}]});
  }else{
   // A paint binding can make Figma expose a computed color mode on descendants.
   label.resolvedVariableModes={theme:'corp',colors:'light'};
   label.width=96;
   label.fills=[{type:'SOLID',color:{r:0,g:0,b:1}}];
   label.boundVariables={fills:[{type:'VARIABLE_ALIAS',id:'paint-alias'}]};
   h.observeChange({nodeChanges:[{id:label.id,node:label,type:'PROPERTY_CHANGE',properties:['resolvedVariableModes','width','fills','boundVariables']}]});
  }
  if(scenario==='text edited')label.characters='Edited label';
  if(scenario==='style edited')label.textStyleId='another-style';
  if(scenario==='font size after auditing')label.fontSize=16;
  if(scenario==='typography binding edited')label.boundVariables.fontSize={type:'VARIABLE_ALIAS',id:'typography-alias'};
  if(scenario==='visibility binding edited')label.boundVariables.visible={type:'VARIABLE_ALIAS',id:'visibility-alias'};
  if(scenario==='unknown binding edited')label.boundVariables.unknown={type:'VARIABLE_ALIAS',id:'unknown-alias'};
  if(scenario==='range typography edited'){
   const segments=label.getStyledTextSegments.bind(label);
   label.getStyledTextSegments=fields=>segments(fields).map(segment=>fields.includes('lineHeight')
    ?Object.assign(segment,{lineHeight:{unit:'PIXELS',value:22}}):segment);
  }
  if(scenario==='explicit mode')button.explicitVariableModes={theme:'other'};
  if(scenario==='OpenType notification'){
   label.openTypeFeatures={TNUM:true};
   h.observeChange({nodeChanges:[{id:label.id,node:label,type:'PROPERTY_CHANGE',properties:['openTypeFeatures']}]});
   await until(()=>h.ui.snapshot().staleActionIds?.includes(typography.id));
   const recorded=h.ui.snapshot().trace.sessions.find(item=>item.requestId===run.runId).native.events.find(event=>event.event==='action-invalidated'&&event.nodeId===label.id);
   assert.deepEqual(recorded.fields,['openTypeFeatures','textSegments']);
   assert.equal(label.textStyleId,'');
   return;
  }
  const applied=await h.ui.action(typography.id);
  const after=h.ui.snapshot();
  const trace=after.trace.sessions.find(item=>item.requestId==='v3-operation-2');
  const expected=scenario==='derived changes'||scenario==='layout binding only';
  assert.equal(applied,expected,trace?.native?.firstFailure?.fields?.join(', '));
  if(expected){
   assert.equal(label.textStyleId,style.id);
   assert.equal(trace.native.events.at(-1).outcome,'success');
   await until(()=>!h.ui.busy());
  }else if(scenario==='page changed during font loading'){
   assert.equal(label.textStyleId,'');
   assert.equal(trace.native.events.at(-1).code,'AUDIT_SOURCE_CHANGED');
   assert.equal(trace.native.events.at(-1).mutationStarted,false);
  }else{
   assert.equal(label.textStyleId,scenario==='style edited'?'another-style':'');
   assert.equal(after.stale,false);
   assert(after.staleActionIds.includes(typography.id));
   const failure=trace.native.firstFailure;
   assert.equal(failure.code,'AUDIT_ACTION_SOURCE_CHANGED');
   assert.equal(failure.mutationStarted,false);
   assert.equal(failure.nodeId,scenario==='explicit mode'?button.id:label.id);
   const changed={
    'text edited':['characters','textSegments'],
    'style edited':['textStyleId','textSegments'],
    'explicit mode':['explicitVariableModes'],
    'typography binding edited':['boundVariables'],
    'visibility binding edited':['boundVariables'],
    'unknown binding edited':['boundVariables'],
    'range typography edited':['textSegments'],
   }[scenario]||['fontSize','textSegments'];
   assert.deepEqual(failure.fields,changed);
   assert.deepEqual(trace.ui.events.at(-1).fields,changed);
  }
 });
}

for(const scenario of [
 'direct parent mode','late parent notification','parent notification during binding','parent mode replaced',
 'target mode changed','explicit parent mode changed','explicit page mode changed','target stroke changed','target identity changed',
 'target modes missing','target modes null','target modes array','target modes malformed','target modes undefined','target modes mixed',
 'target became unreadable',
]){
 test('Sequential Button fill and stroke bindings handle '+scenario,async t=>{
  const payload=structuredClone(embedded.payload),token=payload.tokenCatalogs[0].collections[0].variables[0];
  const color={r:1,g:0,b:0};
  token.actualValuesByMode={mode:[{...color,a:1}]};
  const h=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)});
  const button=h.instance;
  const frame={id:'1:3',type:'FRAME',parent:h.page,name:'Controls',visible:true,children:[button],
   explicitVariableModes:{},resolvedVariableModes:{theme:'corp'}};
  Object.assign(button,{id:'I1:3;2:4',parent:frame,name:'Button',fillStyleId:'',strokeStyleId:'',
   explicitVariableModes:{},resolvedVariableModes:{theme:'corp'},strokes:[{type:'SOLID',color}]});
  if(scenario==='target modes missing')delete button.resolvedVariableModes;
  if(scenario==='target modes null')button.resolvedVariableModes=null;
  if(scenario==='target modes array')button.resolvedVariableModes=[];
  if(scenario==='target modes malformed')button.resolvedVariableModes={theme:42};
  if(scenario==='target modes undefined')button.resolvedVariableModes=undefined;
  if(scenario==='target modes mixed')button.resolvedVariableModes=h.figma.mixed;
  if(scenario==='parent mode replaced')button.explicitVariableModes={theme:'corp'};
  h.page.children=[frame];h.page.selection=[frame];
  const getNode=h.figma.getNodeByIdAsync;
  h.figma.getNodeByIdAsync=async id=>id===button.id?button:getNode(id);
  function exposeParentMode(notify){
   frame.resolvedVariableModes=scenario==='parent mode replaced'?{theme:'contrast'}:{theme:'corp',colors:'light'};
   if(notify)h.observeChange({nodeChanges:[{id:frame.id,node:frame,type:'PROPERTY_CHANGE',properties:['resolvedVariableModes']}]});
  }
  let fills=[{type:'SOLID',color}];
  Object.defineProperty(button,'fills',{get:()=>fills,set:next=>{
   fills=next;
   if(scenario==='parent notification during binding')exposeParentMode(true);
  }});
  let imports=0;
  h.figma.variables.importVariableByKeyAsync=async key=>{
   imports++;
   return {key,id:'VariableID:'+key,resolvedType:'COLOR',variableCollectionId:'colors'};
  };
  h.figma.variables.setBoundVariableForPaint=(paint,field,variable)=>Object.assign({},paint,{boundVariables:{[field]:{type:'VARIABLE_ALIAS',id:variable.id}}});
  const audit=await h.run();
  assert(audit.hasAcceptedResult,audit.lastAttempt?.error);
  const action=field=>audit.originalPayload.visibleViews.customStyles.find(row=>row.id===button.id&&row.reason===field)?.actions?.find(item=>item.kind==='bind-variable');
  assert(action('fill')&&action('stroke'));
  assert.equal(await h.ui.action(action('fill').id),true);
  if(scenario!=='parent notification during binding')exposeParentMode(scenario==='late parent notification');
  if(scenario==='target mode changed'){
   button.resolvedVariableModes={theme:'contrast'};
   frame.explicitVariableModes={theme:'contrast'};
  }
  if(scenario==='target stroke changed')button.strokes=[{type:'SOLID',color:{r:0,g:1,b:0}}];
  if(scenario==='target identity changed'){
   const main=await button.getMainComponentAsync();
   button.getMainComponentAsync=async()=>Object.assign({},main,{id:'another-main'});
  }
  if(scenario==='target became unreadable')Object.defineProperty(button,'resolvedVariableModes',{get(){throw Error('fixture read failed');}});
  if(scenario==='explicit parent mode changed')frame.explicitVariableModes={theme:'contrast'};
  if(scenario==='explicit page mode changed')h.page.explicitVariableModes={theme:'contrast'};
  if(scenario==='late parent notification')await new Promise(setImmediate);
  const applied=await h.ui.action(action('stroke').id);
  const state=h.ui.snapshot();
  const allowed=['direct parent mode','late parent notification','parent notification during binding','parent mode replaced'].includes(scenario);
  const trace=state.trace.sessions.find(item=>item.requestId==='v3-operation-2')?.native;
  assert.equal(applied,allowed,trace?.firstFailure?.fields?.join(', '));
  assert.equal(state.stale,false);
  assert.equal(state.runId,audit.runId);
  assert.deepEqual(state.originalPayload,audit.originalPayload);
  assert.deepEqual(state.paintFixes.map(fix=>fix.field),allowed?['fill','stroke']:['fill']);
  assert.equal(h.posts.filter(m=>m.type==='v3-audit-result').length,1);
  assert.equal(imports,allowed?2:1);
  if(!allowed){
   assert.equal(trace.firstFailure.code,'AUDIT_ACTION_SOURCE_CHANGED');
   assert.equal(trace.firstFailure.mutationStarted,false);
   const fields={
    'target stroke changed':['strokes'],'target identity changed':['mainComponent'],'target became unreadable':[],
    'explicit parent mode changed':['explicitVariableModes'],'explicit page mode changed':['explicitVariableModes'],
   }[scenario]||['resolvedVariableModes'];
   assert.deepEqual(trace.firstFailure.fields,fields);
   if(scenario==='target became unreadable')assert.equal(trace.firstFailure.reason,'node-unreadable');
   const expectedNode=['target mode changed','target stroke changed','target identity changed','target became unreadable'].includes(scenario)
    ?button:scenario==='explicit page mode changed'?h.page:frame;
   assert.equal(trace.firstFailure.nodeId,expectedNode.id);
  }
 });
}

test('Combined paint dependencies keep the shared ancestor mode guard for an unproven consumer',async()=>{
 const frame={id:'frame',type:'FRAME',parent:null,name:'Frame',visible:true,children:[],resolvedVariableModes:{theme:'corp'}};
 const proven={id:'proven',type:'RECTANGLE',parent:frame,name:'Proven',visible:true,resolvedVariableModes:{}};
 const unknown={id:'unknown',type:'RECTANGLE',parent:frame,name:'Unknown',visible:true};
 frame.children=[proven,unknown];
 const observation=createV3SourceObservation();
 await observation.beginTraversal([frame],()=>{});
 await observation.snapshot.prepareNodes([frame,proven,unknown]);
 frame.resolvedVariableModes={theme:'contrast'};
 const impact=new Map([[frame.id,new Set(['resolvedVariableModes'])]]);
 for(const ids of [[proven.id,unknown.id],[unknown.id,proven.id]]){
  const dependency=observation.dependencies(ids,'fill');
  assert.throws(()=>dependency.assertCurrent(),{message:'AUDIT_ACTION_SOURCE_CHANGED'});
  assert.deepEqual(dependency.affectedBy(impact),{reason:'observed-facts-changed',nodeId:frame.id,fields:['resolvedVariableModes']});
 }
});

test('gradient stop actions bind one fill or stroke point and leave sibling findings actionable',async t=>{
 const payload=structuredClone(embedded.payload),collection=payload.tokenCatalogs[0].collections[0];
 const token=collection.variables[0], color={r:1,g:0,b:0,a:.5};
 token.actualValuesByMode={mode:[color]};
 const obsoleteKey='d'.repeat(40);
 collection.variables.push({key:obsoleteKey,name:'Obsolete red',resolvedType:'COLOR',actualValuesByMode:{mode:[color]}});
 payload.resources.tokens[obsoleteKey]={status:'deprecated',closed:false};
 const h=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)});
 const setterCalls=[];
 const alias=id=>({type:'VARIABLE_ALIAS',id});
 const point=(position,binding)=>Object.assign({position,color},binding?{boundVariables:{color:alias(binding)}}:{});
 const gradient=stops=>({type:'GRADIENT_LINEAR',gradientTransform:[[1,0,0],[0,1,0]],opacity:.4,gradientStops:stops});
 const otherPaint={type:'SOLID',color:{r:0,g:1,b:0},visible:false};
 const variableCollectionId='VariableCollectionId:colors';
 const layer={id:'1:3',type:'RECTANGLE',name:'Gradient',parent:h.page,visible:true,fillStyleId:'',strokeStyleId:'',
  resolvedVariableModes:{theme:'corp'},explicitVariableModes:{}};
 const peer={id:'1:4',type:'RECTANGLE',name:'Peer',parent:h.page,visible:true};
 for(const [field, stack] of [
  ['fills',[otherPaint,gradient([point(.65),point(.65),point(1,'VariableID:'+obsoleteKey+'/1:0')])]],
  ['strokes',[gradient([point(0),point(1)])]],
 ]){
  let value=stack;
  Object.defineProperty(layer,field,{get:()=>value,set:next=>{
   value=next;
   setterCalls.push(field);
   const properties=[field];
   if(!layer.resolvedVariableModes[variableCollectionId]){
    layer.resolvedVariableModes={theme:'corp',[variableCollectionId]:'light'};
    properties.push('resolvedVariableModes');
   }
   h.observeChange({nodeChanges:[{id:layer.id,node:layer,type:'PROPERTY_CHANGE',properties}]});
  }});
 }
 h.page.children=[layer,peer];h.page.selection=[layer];
 const imports=[];
 h.figma.variables.importVariableByKeyAsync=async key=>{
  imports.push(key);
  assert.equal(key,token.key,'only active catalog matches can be applied');
  return {key,id:'VariableID:'+key,resolvedType:'COLOR',variableCollectionId};
 };
 h.figma.variables.createVariableAlias=variable=>alias(variable.id);
 const result=await h.run();
 assert(result.hasAcceptedResult,result.lastAttempt?.error);
 const baseline=JSON.stringify(result.originalPayload);
 const paintResults=()=>h.posts.filter(m=>m.type==='v3-audit-result').length;
 const findings=()=>{const state=h.ui.getState();return buildV3Groups(state.result,{},state).groups[0].categories.flatMap(tab=>tab.entries);};
 const card=(field,stopIndex)=>findings().find(row=>row.item.reason===field&&row.item.gradientStop?.stopIndex===stopIndex);
 const first=card('fill',0), coincident=card('fill',1), deprecated=card('fill',2), stroke=card('stroke',0);
 assert.equal(first.actions[0].label,'Привязать');
 assert.equal(deprecated.actions[0].label,'Заменить');
 assert.deepEqual(first.actions.map(action=>action.kind),['bind-variable']);
 const activeId='VariableID:'+token.key;
 h.page.selection=[peer];
 assert.equal(await h.ui.action(first.actions[0].id),true);
 assert.deepEqual(layer.resolvedVariableModes,{theme:'corp',[variableCollectionId]:'light'});
 assert.equal(layer.fills[1].gradientStops[0].boundVariables.color.id,activeId);
 assert.equal(layer.fills[1].gradientStops[1].boundVariables,undefined);
 assert.equal(layer.fills[0],otherPaint);
 assert.equal(layer.fills[1].opacity,.4);
 assert.equal(card('fill',0),undefined);
 assert.equal(card('fill',1).actions[0].id,coincident.actions[0].id);
 assert.equal(card('fill',2).actions[0].id,deprecated.actions[0].id);
 assert.equal(card('stroke',0).actions[0].id,stroke.actions[0].id);
 assert.equal(await h.ui.action(first.actions[0].id),false);
 assert.equal(await h.ui.action(coincident.actions[0].id),true);
 assert.equal(await h.ui.action(stroke.actions[0].id),true);
 assert(card('stroke',1));
 assert.equal(await h.ui.action(deprecated.actions[0].id),true);
 assert.equal(card('fill',2),undefined);
 assert.equal(layer.fills[1].gradientStops[2].boundVariables.color.id,activeId);
 assert.deepEqual(setterCalls,['fills','fills','strokes','fills']);
 assert.equal(imports.length,4);
 const after=h.ui.snapshot();
 assert.equal(after.stale,false);
 assert.equal(after.runId,result.runId);
 assert.equal(JSON.stringify(after.originalPayload),baseline);
 assert.deepEqual(after.paintFixes.map(fix=>[fix.field,fix.gradientStop.paintIndex,fix.gradientStop.stopIndex]),[
  ['fill',1,0],['fill',1,1],['stroke',0,0],['fill',1,2],
 ]);
 assert.equal(paintResults(),1);
 assert.deepEqual(h.calls,[]);
});

for(const {label,beforeModes,afterModes,explicitMode,changedField,collectionId='colors'} of [
 {label:'the bound collection changes an existing mode',beforeModes:{colors:'light'},afterModes:{colors:'dark'},changedField:'resolvedVariableModes'},
 {label:'an unrelated collection appears',beforeModes:{},afterModes:{other:'dark'},changedField:'resolvedVariableModes'},
 {label:'an unrelated collection also appears',beforeModes:{},afterModes:{colors:'light',other:'dark'},changedField:'resolvedVariableModes'},
 {label:'an unrelated collection changes mode',beforeModes:{theme:'corp'},afterModes:{theme:'promo',colors:'light'},changedField:'resolvedVariableModes'},
 {label:'an existing mode is removed',beforeModes:{theme:'corp'},afterModes:{colors:'light'},changedField:'resolvedVariableModes'},
 {label:'an explicit mode also changes',beforeModes:{theme:'corp'},afterModes:{theme:'corp',colors:'light'},explicitMode:'light',changedField:'explicitVariableModes'},
 {label:'the actual token collection is unavailable',beforeModes:{},afterModes:{colors:'light'},collectionId:null,changedField:'resolvedVariableModes'},
 {label:'the previous mode map is unavailable',beforeModes:null,afterModes:{colors:'light'},changedField:'resolvedVariableModes'},
 {label:'the new mode ID is malformed',beforeModes:{},afterModes:{colors:42},changedField:'resolvedVariableModes'},
])test('Color binding rejects a post-write scene change when '+label,async t=>{
 const payload=structuredClone(embedded.payload),token=payload.tokenCatalogs[0].collections[0].variables[0];
 const color={r:1,g:0,b:0};
 token.actualValuesByMode={mode:[color]};
 const h=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)});
 const layer={id:'1:3',type:'RECTANGLE',name:'Color',parent:h.page,visible:true,
  resolvedVariableModes:beforeModes,explicitVariableModes:{}};
 let fills=[{type:'SOLID',color}];
 Object.defineProperty(layer,'fills',{get:()=>fills,set:next=>{
  fills=next;
  layer.resolvedVariableModes=afterModes;
  if(explicitMode)layer.explicitVariableModes={colors:explicitMode};
 }});
 h.page.children=[layer];h.page.selection=[layer];
 h.figma.variables.importVariableByKeyAsync=async key=>({key,id:'VariableID:'+key,resolvedType:'COLOR',variableCollectionId:collectionId});
 h.figma.variables.setBoundVariableForPaint=(paint,field,variable)=>Object.assign({},paint,{boundVariables:{[field]:{type:'VARIABLE_ALIAS',id:variable.id}}});
 const report=await h.run();
 assert(report.hasAcceptedResult,report.lastAttempt?.error);
 const action=report.originalPayload.visibleViews.customStyles[0].actions[0];
 assert.equal(await h.ui.action(action.id),false);
 const state=h.ui.snapshot();
 assert.equal(state.stale,true);
 assert.equal(state.paintFixes,undefined);
 assert.equal(h.posts.filter(m=>m.type==='v3-audit-result').length,1);
 const failure=state.trace.sessions.at(-1).native.firstFailure;
 assert.equal(failure.code,'AUDIT_SOURCE_CHANGED');
 assert.equal(failure.nodeId,layer.id);
 assert.deepEqual(failure.fields,[changedField]);
});

for(const [scenario,expectedReads] of [
 ['active alias chain',['semantic-token','palette-token']],
 ['inactive alias mode',[]],
 ['unrelated addition',['semantic-token','palette-token']],
 ['absent mode',['semantic-token']],
 ['invalid mode',['semantic-token']],
 ['alias cycle',['semantic-token']],
 ['cycle after all additions',['semantic-token','palette-token']],
 ['missing alias',['semantic-token']],
 ['unreadable alias',['semantic-token']],
 ['changed during alias read',['semantic-token','palette-token']],
 ['page changed during alias read',['semantic-token']],
 ['cancelled during alias read',['semantic-token']],
]){
 test('Color binding checks multi-collection mode additions: '+scenario,async t=>{
  const payload=structuredClone(embedded.payload),token=payload.tokenCatalogs[0].collections[0].variables[0];
  const color={r:1,g:0,b:0};
  token.actualValuesByMode={mode:[color]};
  const h=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)});
  const layer={id:'1:3',type:'VECTOR',name:'Paint',parent:h.instance,visible:true,
   resolvedVariableModes:{theme:'corp'},explicitVariableModes:{}};
  const sibling={id:'1:4',type:'RECTANGLE',name:'Other paint',parent:h.instance,visible:true,fills:[{type:'SOLID',color}]};
  let fills=[{type:'SOLID',color}];
  Object.defineProperty(layer,'fills',{get:()=>fills,set:next=>{
   fills=next;
   layer.resolvedVariableModes={theme:'corp',colors:scenario==='inactive alias mode'?'dark':'light',semantic:'base',palette:'base'};
   if(scenario==='unrelated addition')layer.resolvedVariableModes.other='default';
   if(scenario==='absent mode')delete layer.resolvedVariableModes.semantic;
   if(scenario==='invalid mode')layer.resolvedVariableModes.semantic='unknown';
   h.observeChange({nodeChanges:[{id:layer.id,node:layer,type:'PROPERTY_CHANGE',properties:['fills','resolvedVariableModes']}]});
  }});
  h.instance.children=[layer,sibling];
  const reference=id=>({type:'VARIABLE_ALIAS',id});
  h.figma.variables.importVariableByKeyAsync=async key=>({key,id:'main-token',resolvedType:'COLOR',variableCollectionId:'colors',
   valuesByMode:{light:reference('semantic-token'),dark:color}});
  const reads=[];
  h.figma.variables.getVariableByIdAsync=async id=>{
   reads.push(id);
   if(scenario==='changed during alias read')layer.resolvedVariableModes.theme='changed';
   if(scenario==='page changed during alias read')h.figma.currentPage={id:'different-page'};
   if(scenario==='cancelled during alias read')h.send({type:'v3-audit-cancel',schemaVersion:'apollo.v3-audit-bridge.v1',requestId:h.ui.snapshot().trace.sessions.at(-1).requestId});
   if(scenario==='unreadable alias')throw Error('synthetic Figma read failure');
   if(scenario==='missing alias')return null;
   if(id==='semantic-token')return {id,resolvedType:'COLOR',variableCollectionId:'semantic',
    valuesByMode:{base:reference(scenario==='alias cycle'?'main-token':'palette-token')}};
   if(id==='palette-token')return {id,resolvedType:'COLOR',variableCollectionId:'palette',
    valuesByMode:{base:scenario==='cycle after all additions'?reference('semantic-token'):color}};
   return null;
  };
  h.figma.variables.setBoundVariableForPaint=(paint,field,variable)=>Object.assign({},paint,{boundVariables:{[field]:reference(variable.id)}});
  const original=await h.run();
  assert(original.hasAcceptedResult,original.lastAttempt?.error);
  const actionFor=id=>original.originalPayload.visibleViews.customStyles.find(row=>row.id===id).actions[0];
  const success=scenario==='active alias chain';
  assert.equal(await h.ui.action(actionFor(layer.id).id),success);
  assert.equal(layer.fills[0].boundVariables.color.id,'main-token','native write completed before the proof');
  const after=h.ui.snapshot();
  assert.equal(after.stale,!success);
  assert.equal(after.runId,original.runId);
  assert.deepEqual(after.originalPayload,original.originalPayload);
  if(success){
   assert.deepEqual(after.paintFixes,[{nodeId:layer.id,field:'fill'}]);
   assert.equal(await h.ui.action(actionFor(sibling.id).id),true);
  }else{
   assert.equal(after.paintFixes,undefined);
   const failure=after.trace.sessions.at(-1).native.firstFailure;
   if(scenario==='cancelled during alias read'){
    assert.equal(failure.code,'AUDIT_CANCELLED');
   }else if(scenario==='page changed during alias read'){
    assert.equal(failure.code,'AUDIT_SOURCE_CHANGED');
    assert.equal(failure.reason,'page-changed');
   }else{
    assert.equal(failure.code,'AUDIT_SOURCE_CHANGED');
    assert.equal(failure.nodeId,layer.id);
    assert.deepEqual(failure.fields,['resolvedVariableModes']);
   }
  }
  assert.deepEqual(reads,expectedReads);
  assert.equal(h.posts.filter(message=>message.type==='v3-audit-result').length,1);
 });
}

test('gradient binding updates a single text range and retains other ranges',async t=>{
 const payload=structuredClone(embedded.payload), token=payload.tokenCatalogs[0].collections[0].variables[0];
 const color={r:1,g:0,b:0,a:1};token.actualValuesByMode={mode:[color]};
 const h=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)});
 const paint=()=>[{type:'GRADIENT_LINEAR',gradientTransform:[[1,0,0],[0,1,0]],gradientStops:[{position:0,color},{position:1,color}]}];
 const rangePaints=[paint(),paint()], font={family:'Inter',style:'Regular'};
 const writes=[],loaded=[];
 const node={id:'1:3',type:'TEXT',name:'Text',characters:'ABCD',parent:h.page,visible:true,
  fills:h.figma.mixed,fillStyleId:h.figma.mixed,textStyleId:'',fontName:font,fontSize:16,
  lineHeight:{unit:'PIXELS',value:20},letterSpacing:{unit:'PIXELS',value:0},openTypeFeatures:{},boundVariables:{},
  getStyledTextSegments:()=>rangePaints.map((fills,i)=>({start:2*i,end:2*i+2,fillStyleId:'',textStyleId:'',fills})),
  getRangeFillStyleId:()=>'',
  getRangeFills:(start,end)=>end===start+2?rangePaints[start/2]:h.figma.mixed,
  getRangeAllFontNames:(start,end)=>{ assert.deepEqual([start,end],[2,4]);return [font]; },
  setRangeFills(start,end,paints){
   assert(loaded.length);
   rangePaints[start/2]=paints;
   writes.push([start,end]);
   this.boundVariables={textRangeFills:[paints[0].gradientStops[0].boundVariables.color]};
   h.observeChange({nodeChanges:[{id:this.id,node:this,type:'PROPERTY_CHANGE',properties:['fills','boundVariables']}]});
  },
 };
 h.figma.loadFontAsync=async font=>{loaded.push(font);};
 h.figma.variables.importVariableByKeyAsync=async key=>({key,id:'VariableID:'+key,resolvedType:'COLOR'});
 h.figma.variables.createVariableAlias=variable=>({type:'VARIABLE_ALIAS',id:variable.id});
 h.page.children=[node];h.page.selection=[node];
 const before=await h.run();
 const gradientFindings=before.originalPayload.visibleViews.customStyles.filter(row=>row.gradientStop);
 const target=gradientFindings.find(row=>row.gradientStop.textStart===2&&row.gradientStop.stopIndex===0);
 assert.equal(await h.ui.action(target.actions[0].id),true);
 assert.deepEqual(writes,[[2,4]]);
 assert.equal(rangePaints[0][0].gradientStops[0].boundVariables,undefined);
 assert.equal(rangePaints[1][0].gradientStops[1].boundVariables,undefined);
 const state=h.ui.getState();
 const remaining=buildV3Groups(state.result,{},state).groups[0].categories.flatMap(tab=>tab.entries)
  .filter(row=>row.item.gradientStop);
 assert.deepEqual(remaining.map(row=>[row.item.gradientStop.textStart,row.item.gradientStop.stopIndex]),[[0,0],[0,1],[2,1]]);
 assert.equal(h.posts.filter(m=>m.type==='v3-audit-result').length,1);
});

for(const [reason,expectedError] of [
 ['Figma does not retain the alias','AUDIT_ACTION_UNCONFIRMED'],
 ['the target changes during import','AUDIT_ACTION_SOURCE_CHANGED'],
 ['an incompatible variable is returned','AUDIT_ACTION_FAILED'],
 ['a different published variable is returned','AUDIT_ACTION_FAILED'],
])test('a gradient action retains its finding when '+reason,async t=>{
 const payload=structuredClone(embedded.payload),token=payload.tokenCatalogs[0].collections[0].variables[0];
 const color={r:1,g:0,b:0,a:1};token.actualValuesByMode={mode:[color]};
 const h=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)});
 const stop=position=>({position,color});
 let fills=[{type:'GRADIENT_LINEAR',gradientTransform:[[1,0,0],[0,1,0]],gradientStops:[stop(0),stop(1)]}], writes=0;
 const layer={id:'1:3',type:'RECTANGLE',name:'Gradient',parent:h.page,visible:true,fillStyleId:'',
  get fills(){return fills;},set fills(value){writes++;}};
 h.page.children=[layer];h.page.selection=[layer];
 h.figma.variables.importVariableByKeyAsync=async key=>{
  if(reason==='the target changes during import')fills=[Object.assign({},fills[0],{gradientStops:[stop(.5),stop(1)]})];
  return {
   key:reason==='a different published variable is returned'?externalKey:key,
   id:'VariableID:'+key,
   resolvedType:reason==='an incompatible variable is returned'?'FLOAT':'COLOR',
  };
 };
 h.figma.variables.createVariableAlias=variable=>({type:'VARIABLE_ALIAS',id:variable.id});
 const result=await h.run();
 const target=result.originalPayload.visibleViews.customStyles.find(row=>row.gradientStop?.stopIndex===0);
 assert.equal(await h.ui.action(target.actions[0].id),false);
 assert.equal(writes,reason==='Figma does not retain the alias'?1:0);
 const state=h.ui.snapshot();
 assert.equal(state.paintFixes,undefined);
 assert.deepEqual(state.originalPayload,result.originalPayload);
 assert.equal(h.posts.filter(m=>m.type==='v3-audit-result').length,1);
 const error=h.posts.find(m=>m.type==='v3-audit-operation-error');
 assert.equal(error.code,expectedError);
});


test('Loading refuses readiness when neither Proxy nor the required startup index is available',async t=>{
  const h=fixture(t,{built:true,delivery:async()=>{throw Error('ECONNREFUSED');}});
  h.preload();await until(()=>h.calls.includes(repositoryPath));
  const buildId=createHash('sha256').update(fs.readFileSync(path.join(__dirname,'../dist/build-inputs.json'))).digest('hex');
  await h.send({type:'apollo-resource-request',requestId:'offline-bootstrap',buildId});
  await until(()=>h.posts.some(m=>m.type==='apollo-resource-result'&&m.requestId==='offline-bootstrap'));
  const ready=h.posts.find(m=>m.type==='apollo-resource-result'&&m.requestId==='offline-bootstrap');
  assert.equal(ready?.error,'AUDIT_ATHENA_INDEX_UNAVAILABLE');
  assert.deepEqual(Object.keys(ready).sort(),['buildId','error','requestId','type']);assert.equal(ready.buildId,buildId);
  assert.equal(await h.controller.startAudit(),true);
  await until(()=>!h.ui.busy());
  assert.equal(h.ui.snapshot().hasAcceptedResult,false);
  assert.equal(h.ui.snapshot().lastAttempt.error,'AUDIT_ATHENA_INDEX_UNAVAILABLE');
  assert.equal(h.swaps(),0);assert.equal(h.ui.busy(),false);
});

test('native preparation timings keep the validated result and reject a bad digest before indexing',async()=>{
 const stages=[];
 const read=runtime.exports.readOfflineAuditIndex;
 const result=await read({source:'proxy',text:JSON.stringify(embedded)},()=>{},(stage,ms)=>stages.push({stage,ms}));
 assert.equal(result.index.dataId,embedded.dataId);
 assert.deepEqual(stages.map(x=>x.stage),['parse','hash','index']);
 assert(stages.every(x=>Number.isFinite(x.ms)&&x.ms>=0));
 const invalidStages=[];
 await assert.rejects(read({source:'proxy',text:JSON.stringify({...embedded,dataId:'0'.repeat(64)})},()=>{},stage=>invalidStages.push(stage)),/AUDIT_ATHENA_INDEX_INVALID/);
 assert(!invalidStages.includes('index'));
});

for(const mode of ['browser','unavailable','wrong','malformed'])test('native startup retains integrity with SHA relay: '+mode,async t=>{
 const h=fixture(t,{delivery:pathname=>Response.json(pathname===compactPath?embedded:startupRegistry()),
  hashReply:mode==='browser'?undefined:reply=>{
   const changed=Object.assign({},reply);
   if(mode==='unavailable'){delete changed.result;changed.error='AUDIT_CRYPTO_UNAVAILABLE';}
   else changed.result=mode==='wrong'?'0'.repeat(64):true;
   return changed;
  }});
 if(mode==='wrong'||mode==='malformed')await assert.rejects(h.preload(),/AUDIT_ATHENA_INDEX_INVALID/);
 else{await h.preload();assert.equal((await h.run()).hasAcceptedResult,true);}
 const requests=h.posts.filter(m=>m.operation==='sha256');assert.equal(requests.length,1);
 assert.equal(requests[0].text,JSON.stringify(embedded.payload));
 assert.deepEqual(h.calls,mode==='wrong'||mode==='malformed'?[compactPath]:[compactPath,legacyComponentsPath]);
 assert.equal(h.swaps(),0);
});

for(const invalid of [false,true])test('Loading waits for both Supabase gzip files: '+(invalid?'rejects bad registry':'iOS and Glassur reuse'),async t=>{
 let finish,finishRegistry;
 const h=fixture(t,{delivery:pathname=>{
  if([compactPath,legacyComponentsPath].includes(pathname))return new Response(null,{status:404});
  if(pathname===repositoryPath)return new Promise(resolve=>finish=resolve);
  assert.equal(pathname,pagesRegistryPath);return new Promise(resolve=>finishRegistry=resolve);
 }});
 let settled=false;
 const ready=h.preload().then(()=>settled=true,error=>{settled=error.message;});
 await until(()=>!!finish);finish(Response.json(embedded));await until(()=>!!finishRegistry);
 assert.equal(settled,false);
 const registry=startupRegistry();
 if(invalid)registry.registryId='0'.repeat(64);
 finishRegistry(Response.json({schemaVersion:'apollo.liquid-glass-pages.v1',migrationIndexDataId:embedded.dataId,registries:{[embedded.dataId]:registry}}));
 await ready;
 if(invalid){assert.equal(settled,'AUDIT_LIQUID_GLASS_DATA_INVALID');return;}
 assert.equal(settled,true);const calls=h.calls.slice();
 assert(h.controller.updateSetting('pickerLabel','iOS'));
 assert.equal((await h.run()).hasAcceptedResult,true);assert((await h.glassur()).migration.catalog);
 assert.deepEqual(h.calls,calls);assert.deepEqual(calls,[compactPath,repositoryPath,legacyComponentsPath,pagesRegistryPath]);
 assert.equal(h.swaps(),0);
});

test('Loading rejects a complete startup index with an invalid hash',async t=>{
 const h=fixture(t,{built:true,delivery:()=>Response.json(Object.assign({},embedded,{dataId:'0'.repeat(64)}))});
 const buildId=createHash('sha256').update(fs.readFileSync(path.join(__dirname,'../dist/build-inputs.json'))).digest('hex');
 await h.send({type:'apollo-resource-request',requestId:'startup-bad-hash',buildId});
 await until(()=>h.posts.some(m=>m.type==='apollo-resource-result'&&m.requestId==='startup-bad-hash'));
 const reply=h.posts.find(m=>m.type==='apollo-resource-result'&&m.requestId==='startup-bad-hash');assert.equal(reply?.error,'AUDIT_ATHENA_INDEX_INVALID');assert.equal(h.swaps(),0);
});

test('compiled startup does not hold a serial host handler while waiting for its data replies',async t=>{
 const h=fixture(t,{built:true,serialized:true,delivery:pathname=>{
  if(pathname===compactPath)return Response.json(embedded);
  assert.equal(pathname,legacyComponentsPath);return Response.json(startupRegistry());
 }});
 await h.preload();
 const buildId=createHash('sha256').update(fs.readFileSync(path.join(__dirname,'../dist/build-inputs.json'))).digest('hex');
 const request=h.send({type:'apollo-resource-request',requestId:'serial-startup',buildId});
 const returned=await Promise.race([request.then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),300))]);
 assert.equal(returned,true,'Bootstrap must release the host callback so data responses can enter');
 await until(()=>h.posts.some(m=>m.type==='apollo-resource-result'&&m.requestId==='serial-startup'));
 const result=h.posts.find(m=>m.type==='apollo-resource-result'&&m.requestId==='serial-startup');assert.equal(result.error,undefined);
 const progress=h.posts.filter(m=>m.type==='apollo-resource-progress'&&m.requestId==='serial-startup');
 assert(progress.some(m=>m.stage==='athena-verify'));assert(progress.some(m=>m.stage==='glassur-verify'));
 assert(progress.every((m,i)=>m.buildId===buildId&&m.sequence>0&&(!i||m.sequence>progress[i-1].sequence)));
 assert.equal((await h.run()).hasAcceptedResult,true);assert.deepEqual(h.calls,[compactPath,legacyComponentsPath]);
});

for(const mode of ['geometry','extra','theme','target','explicit','lost','unknown','late edit','batch','mismatch',
 'unrelated change','unrelated removal','mixed additions','per instance','invalid map','late conflict'])test('Corporate availability before first swap: '+mode,async t=>{
 const h=fixture(t);
 const parent={id:'3:1',type:'FRAME',visible:true,parent:h.page,height:500,name:'Shared',explicitVariableModes:{},resolvedVariableModes:{theme:'corp'}};
 const first=Object.assign(h.instance,{parent,resolvedVariableModes:{theme:'corp',colors:'day'},explicitVariableModes:{}});
 const second=Object.assign({},first,{id:'1:3',name:'Other',resolvedVariableModes:{theme:'corp',colors:'day'}});
 let secondMain=await first.getMainComponentAsync();
 second.getMainComponentAsync=async()=>secondMain;
 second.swapComponent=main=>{secondMain=main;};
 parent.children=[first,second];h.page.children=[parent];h.page.selection=[parent];
 h.figma.getNodeByIdAsync=async id=>[parent,first,second].find(n=>n.id===id)||null;
 if(mode==='unknown')delete second.resolvedVariableModes;
 if(mode==='unrelated change'||mode==='unrelated removal')parent.resolvedVariableModes.other='day';
 if(mode==='per instance')second.resolvedVariableModes.other='night';
 const result=await captureWhileReadingLibrary(h,()=>{
  parent.height++;
  if(mode==='unrelated change')parent.resolvedVariableModes.other='night';
  if(mode==='unrelated removal')delete parent.resolvedVariableModes.other;
  if(mode==='mixed additions')parent.resolvedVariableModes={theme:'corp',colors:'day',other:'night'};
  if(mode==='per instance'||mode==='late conflict')parent.resolvedVariableModes.other='day';
  if(mode==='invalid map')parent.resolvedVariableModes.other=null;
  if(mode==='lost')parent.resolvedVariableModes={};
  if(['extra','target','unknown','late edit','batch','mismatch'].includes(mode))parent.resolvedVariableModes={theme:'corp',colors:mode==='mismatch'?'night':'day'};
  if(mode==='theme')parent.resolvedVariableModes={theme:'other'};
  if(mode==='explicit')parent.explicitVariableModes={theme:'other'};
  if(mode==='target')first.resolvedVariableModes={theme:'other'};
  h.observeChange({nodeChanges:[{type:'PROPERTY_CHANGE',node:parent,id:parent.id,properties:['height']}]});
 });
 assert(result.hasAcceptedResult,result.lastAttempt.error);
 const rows=result.originalPayload.visibleViews.themization;
 assert.equal(rows.length,2);
 const stale=rows.filter(row=>result.staleActionIds?.includes(row.actions[0].id)).map(row=>row.nodeId);
 const both=['theme','lost','explicit','mismatch','invalid map'].includes(mode);
 assert.deepEqual(stale,both?[first.id,second.id]:mode==='target'?[first.id]:['unknown','per instance'].includes(mode)?[second.id]:[]);
 const checks=result.trace.sessions[0].native.events.filter(event=>event.event==='component-mode-check');
 if(mode==='per instance')assert.deepEqual(checks.map(e=>[e.nodeId,e.outcome,e.reason,e.total,e.checked]),[
  [first.id,'kept','unrelated-modes',1,0],[second.id,'blocked','mode-conflict',1,1],
 ]);
 if(mode==='mixed additions')assert(checks.some(e=>e.outcome==='kept'&&e.reason==='matching-modes'&&e.total===2&&e.checked===1));
 if(mode==='invalid map')assert(checks.some(e=>e.outcome==='blocked'&&e.reason==='mode-map-unavailable'));
 if(mode==='late edit')parent.explicitVariableModes={theme:'other'};
 if(mode==='late conflict')parent.resolvedVariableModes.colors='night';
 if(mode==='batch'){
  assert.equal(await h.ui.replaceAllCorporate(result.runId),true);
  assert.equal((await first.getMainComponentAsync()).key,targetKey);
  assert.equal(secondMain.key,targetKey);
  return;
 }
 const available=rows.find(row=>!stale.includes(row.nodeId));
 if(available){
  await h.ui.action(available.actions[0].id);
  await until(()=>!h.ui.busy());
  assert.equal(h.swaps()+Number(secondMain.key===targetKey),mode.startsWith('late ')?0:1);
 }
});

test('a separate edit during a failed swap prevents global Undo and stops the batch',async t=>{
 const h=fixture(t),pair=corpButtonFixture(h,'lose-icon');
 const sibling={id:'1:8',type:'FRAME',name:'Neighbor',parent:h.page,visible:true,children:[]};
 h.page.children.push(sibling);
 const swap=h.instance.swapComponent;
 h.instance.swapComponent=function(main){
  swap.call(this,main);
  sibling.name='Independent edit';
  h.observeChange({nodeChanges:[{type:'PROPERTY_CHANGE',id:sibling.id,node:sibling,properties:['name']}]});
 };
 const result=await h.run();
 assert.equal(await h.ui.replaceAllCorporate(result.runId),false);
 await until(()=>!h.ui.busy());
 assert.equal(pair.stats().swaps,1);
 assert.equal(pair.stats().undos,0);
 assert.equal(sibling.name,'Independent edit');
 const trace=h.ui.snapshot().trace.sessions.flatMap(s=>s.native?.events||[]);
 assert(trace.some(e=>e.event==='component-swap-failed'&&e.outcome==='unverified'));
});

test('Corporate availability before first swap: geometry on a shared frame with seven nested direct replacements',async t=>{
 const h=fixture(t);
 const frame={id:'3:1',parent:h.page,name:'Shared',type:'FRAME',height:400,visible:true,explicitVariableModes:{},resolvedVariableModes:{theme:'corp'}};
 const group={...frame,id:'3:2',parent:frame,name:'Group'};
 const sibling={...frame,id:'3:3',parent:frame,name:'Sibling',children:[],resolvedVariableModes:{other:'day'}};
 const source=await h.instance.getMainComponentAsync();
 const instances=Array.from({length:7},(_,index)=>{
  let current=source;
  return {...h.instance,id:'1:'+(index+2),parent:group,explicitVariableModes:{},resolvedVariableModes:{theme:'corp'},
   getMainComponentAsync:async()=>current,swapComponent(main){current=main;}};
 });
 h.page.children=h.page.selection=[frame];frame.children=[group,sibling];group.children=instances;
 h.figma.getNodeByIdAsync=async id=>[frame,group,sibling,...instances].find(n=>n.id===id)||null;
 const result=await captureWhileReadingLibrary(h,()=>{
  for(const node of [sibling,group]){
   node.height++;frame.height++;
   frame.resolvedVariableModes={theme:'corp',other:'day'};
   h.observeChange({nodeChanges:[node,frame].map(n=>({type:'PROPERTY_CHANGE',node:n,id:n.id,properties:['height']}))});
  }
 });
 assert(result.hasAcceptedResult,result.lastAttempt.error);
 assert.equal(result.originalPayload.visibleViews.themization.length,7);
 assert.deepEqual(result.staleActionIds||[],[]);
 const checks=result.trace.sessions[0].native.events.filter(event=>event.event==='component-mode-check');
 assert.equal(checks.length,7);
 assert(checks.every(e=>e.stage==='publish'&&e.outcome==='kept'&&e.reason==='unrelated-modes'));
 assert.equal(await h.ui.replaceAllCorporate(result.runId),true);
 for(const instance of instances)assert.equal((await instance.getMainComponentAsync()).key,targetKey);
});

for(const mode of ['owned','live root','foreign','unrelated','topology','stale child','wrong main','other field'])test('Nested Tag recheck after a rendered mainComponent notification: '+mode,async t=>{
 let captures=0;
 const h=fixture(t,{index(){
  if(++captures===2){
   const id=mode==='unrelated'?'I3:1;6:2;5:12':'I3:1;6:2;5:1';
   const properties=mode==='topology'?['mainComponent','children']:['mainComponent','width','height','effectStyleId'];
   if(mode==='other field')properties.push('componentProperties');
   const node=mode==='foreign'?{id,type:'INSTANCE',parent:sibling}:mode==='live root'?tag:undefined;
   h.observeChange({nodeChanges:[{id,node,type:'PROPERTY_CHANGE',properties}]});
   if(mode==='stale child')tag.children=[];
   if(mode==='wrong main')tag.getMainComponentAsync=async()=>legacy;
  }
  return getFixtureIndex();
 }});
 const legacy=await h.instance.getMainComponentAsync();
 const group={id:'3:1',name:'Group',parent:h.page,type:'INSTANCE',visible:true,componentProperties:{},
  getMainComponentAsync:async()=>({...legacy,key:externalKey,parent:null})};
 const tag=Object.assign(h.instance,{id:'I3:1;6:3',parent:group});
 const label={id:'I3:1;6:2;5:1;9:4',name:'Label',visible:true,type:'TEXT',characters:'Example',parent:tag,fontName:{family:'Inter',style:'Regular'}};
 tag.children=[label];group.children=[tag];
 let secondMain=legacy;
 const sibling={...tag,id:'3:2',parent:h.page,children:[],getMainComponentAsync:async()=>secondMain,swapComponent(next){secondMain=next;}};
 h.page.children=h.page.selection=[group,sibling];
 h.figma.getNodeByIdAsync=async id=>[group,tag,label,sibling].find(node=>node.id===id)||null;
 const result=await h.run();
 assert.equal(result.originalPayload.visibleViews.themization.length,2);
 const owned=mode==='owned'||mode==='live root';
 const success=await h.ui.replaceAllCorporate(result.runId);
 const recheck=h.posts.find(m=>m.type==='v3-audit-result'&&m.requestId!==result.runId);
 assert.equal(recheck?.sourceChange?.reason,owned?'swap-branch-unobserved':'outside-observation');
 assert.equal(success,owned);
 assert.equal(secondMain.key,owned?targetKey:legacyKey);
 assert.equal(h.ui.snapshot().originalPayload.mutationAvailable,owned);
});

for(const mode of ['retained','reset','two icons','ambiguous','foreign','wrong placeholder','lost icon',
 'conflicting id','two unknown paths','renamed target','one named sibling','wrong renamed default'])test('Input numbered addon preserves the selected icon: '+mode,async t=>{
 const route=require('../src/v3-audit/corporate-core-migrations.json').find(r=>r.targetName==='[D] Input'&&r.sourceName.includes('[Corporate]'));
 const [from,to]=Object.entries(route.variants)[0];
 const payload=structuredClone(embedded.payload),rows=payload.components.rows;
 rows[route.sourceKey]={...rows[rows[legacyKey].componentKey],name:route.sourceName};
 rows[from]={...rows[legacyKey],componentKey:route.sourceKey};
 const h=fixture(t,{index:()=>createOfflineAuditIndex(payload,embedded.dataId)}),root=h.instance;
 const main=(key,parent)=>({id:key,key,type:'COMPONENT',name:key,remote:true,children:[],parent:parent?{type:'COMPONENT_SET',key:parent}:null});
 const source=main(from,route.sourceKey),target=main(to,route.targetKey);
 const placeholder=main('placeholder'),addon=main('addon'),foreign=main('different'),fallback=main('default');
 const arrow=main('arrow'),calendar=main('calendar');
 let current=source,undos=0;
 function part(id,name,component,icon=fallback){
  let selected=component;
  const layer={id,name,visible:true,type:'INSTANCE',componentProperties:{},children:[],getMainComponentAsync:async()=>selected,
   swapComponent(next){
    if(mode==='lost icon'&&next===arrow)return;
    selected=next;
    if(next===addon)this.children=[part(id+';9:1','Icon',fallback)];
   }};
  if(component===addon)layer.children=[part(id+';9:1','Icon',icon)];
  return layer;
 }
 const slots=(id,children)=>({id,type:'FRAME',name:'RightAddons',visible:true,children});
 source.children=[slots('5:1',[part('5:2','RightAddon2',placeholder),part('5:3','RightAddon1',placeholder)])];
 target.children=[slots('6:1',[part('6:2',mode==='ambiguous'?'RightAddon1':'RightAddon2',placeholder),
  part('6:3','RightAddon1',mode==='wrong placeholder'||mode==='wrong renamed default'?foreign:placeholder)])];
 const two=mode==='two icons'||mode==='two unknown paths';
 const right=part(mode==='two unknown paths'||mode==='one named sibling'?'I1:2;7:3':'I1:2;5:3','🔩 Addon',addon,arrow);
 const other=two?part(mode==='two unknown paths'?'I1:2;7:2':'I1:2;5:2','🔩 Addon',addon,calendar):part('I1:2;5:2','RightAddon2',placeholder);
 const original=slots('I1:2;5:1',[other,right]);
 root.children=[original];root.overrides=original.children.filter(n=>n.name==='🔩 Addon').map(n=>({id:n.id,overriddenFields:['mainComponent']}));
 root.componentProperties={};root.getMainComponentAsync=async()=>current;
 root.swapComponent=next=>{
  current=next;
  const selected=mode==='retained'?addon:mode==='foreign'?foreign:placeholder;
  const renamed=mode==='renamed target'||mode==='wrong renamed default';
  const first=part(mode==='conflicting id'?'I1:2;6:2':'I1:2;6:3',renamed?'🔩 Addon':'RightAddon1',selected,arrow);
  root.children=[slots('I1:2;6:1',[part(mode==='conflicting id'?'I1:2;6:3':'I1:2;6:2','RightAddon2',placeholder),first])];
 };
 h.figma.importComponentByKeyAsync=async key=>key===from?source:target;
 h.figma.commitUndo=()=>{};
 h.figma.triggerUndo=()=>{undos++;current=source;root.children=[original];};
 const audit=await h.run();
 const action=audit.originalPayload.visibleViews.themization[0].actions[0];
 const accepted=await h.ui.action(action.id);
 await until(()=>!h.ui.busy());
 const ok=['retained','reset','two icons','renamed target','one named sibling'].includes(mode);
 assert.equal(accepted,ok,JSON.stringify(h.posts.findLast(m=>m.trace?.firstFailure)?.trace.firstFailure));
 assert.equal(undos,ok?0:1);assert.equal(current,ok?target:source);
 const [second,first]=root.children[0].children;
 assert.equal(await first.getMainComponentAsync(),addon);
 assert.equal(await first.children[0].getMainComponentAsync(),arrow);
 if(two)assert.equal(await second.children[0].getMainComponentAsync(),calendar);
 else assert.equal(await second.getMainComponentAsync(),placeholder);
});

test('Corporate batch keeps both page actions after the last top stroke notification',async t=>{
 let captures=0;
 const h=fixture(t,{index(){
  if(++captures===6)h.observeChange({nodeChanges:[
   {id:last.id,node:last,type:'PROPERTY_CHANGE',properties:['mainComponent','width','height','strokeRightWeight','strokeLeftWeight','strokeBottomWeight','fills','stokeTopWeight','strokes','opacity','name','componentProperties']},
   {id:'I'+last.id+';9:1;9:2',type:'PROPERTY_CHANGE',properties:['componentProperties']},
  ]});
  return getFixtureIndex();
 }});
 const source=await h.instance.getMainComponentAsync();
 const instances=Array.from({length:5},(_,i)=>{
  let main=source;
  return {...h.instance,id:'1:'+(i+2),getMainComponentAsync:async()=>main,swapComponent(next){main=next;}};
 });
 const last=Object.assign(instances[4],{width:260,height:56,strokeTopWeight:1,strokeBottomWeight:1,
  strokeLeftWeight:1,strokeRightWeight:1,fills:[],strokes:[]});
 h.page.children=h.page.selection=instances;
 const theme={id:'theme',key:'theme-key',name:'Theme',remote:true,modes:[{modeId:'promo',name:'Promo'},{modeId:'corp',name:'Corp'}]};
 const font={id:'font',key:'font-key',name:'Font',remote:true,modes:[{modeId:'system',name:'System (SF)'},{modeId:'alfa',name:'AlfaSans'}]};
 h.page.explicitVariableModes={theme:'promo',font:'system'};
 h.page.setExplicitVariableModeForCollection=(collection,mode)=>{h.page.explicitVariableModes[collection.id]=mode;};
 h.figma.variables.getVariableCollectionByIdAsync=async id=>[theme,font].find(c=>c.id===id)??null;
 const result=await h.run();
 assert.equal(result.originalPayload.visibleViews.themization.length,5);
 const success=await h.ui.replaceAllCorporate(result.runId);
 const final=h.ui.snapshot();
 assert.equal(final.originalPayload.visibleViews.themization.length,0);
 assert.equal(final.originalPayload.mutationAvailable,true,final.sourceChange?.reason);
 assert.equal(success,true);
 assert.equal(final.operation.message,'Заменено 5 из 5.');
 for(const kind of ['theme','font']){
  const current=h.ui.snapshot();
  const action=current.originalPayload.baseChecks.find(b=>b.id===kind).actions[0];
  assert(!current.staleActionIds?.includes(action.id));
  assert(await h.ui.action(action.id));
  await until(()=>!h.ui.busy());
 }
 assert.deepEqual(h.page.explicitVariableModes,{theme:'corp',font:'alfa'});
});

for(const field of ['stokeTopWeight','strokeTopWeight'])test('Top stroke notifications compare the actual observed value: '+field,async t=>{
 const h=fixture(t),node=h.instance,guard=()=>{};
 node.strokeTopWeight=1;
 const observation=createV3SourceObservation();
 await observation.beginTraversal([node],guard);
 await observation.snapshot.prepareNodes([node]);
 const event={nodeChanges:[{id:node.id,node,type:'PROPERTY_CHANGE',properties:[field]}]};
 observation.queueCaptureChange(event);
 assert.deepEqual(await observation.finishCapture(guard),new Map());
 assert.equal(await observation.unchanged(event,true),true);
 assert.deepEqual(await observation.impacts(event),new Map());
 node.strokeTopWeight=2;
 const changed=new Map([[node.id,new Set(['strokeTopWeight'])]]);
 observation.queueCaptureChange(event);
 assert.deepEqual(await observation.finishCapture(guard),changed);
 assert.deepEqual(await observation.impacts(event),changed);
 assert.equal(await observation.unchanged(event,true),false);
});

test('Top stroke notification without observed strokeTopWeight cannot authorize a write',async t=>{
 const h=fixture(t);
 const result=await captureWhileReadingLibrary(h,()=>{
  h.observeChange({nodeChanges:[{id:h.instance.id,node:h.instance,type:'PROPERTY_CHANGE',properties:['stokeTopWeight']}]});
 });
 assert.equal(result.sourceChange.reason,'unobserved-property');
 assert.equal(result.originalPayload.mutationAvailable,false);
});
