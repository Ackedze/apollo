'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),crypto=require('node:crypto'),esbuild=require('esbuild');
const transport=require('../src/v3-audit/transport'),protocol=require('../src/v3-audit/protocol');
const {collectTexts}=require('../src/v3-audit/ux-writer-original-collector');
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=';
const compiled=esbuild.buildSync({stdin:{contents:"export {createV3NativePort} from './native-port'; export {collectApolloTextFacts} from './stats/textReport';",resolveDir:path.join(__dirname,'../src/v3-audit'),loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs',supported:{'object-rest-spread':false}}).outputFiles[0].text;
const mod={exports:{}};new Function('require','module','exports',compiled)(require,mod,mod.exports);
const url='https://ackedze.github.io/design-system_ab/policy.json',fileId='a'.repeat(64);
const policy={schemaVersion:protocol.SCHEMA,entryUrl:url,policyFileId:fileId,files:[{id:fileId,sha256:'b'.repeat(64),bytes:10,urls:[url]}]};
const manifest=Object.assign({dataId:crypto.createHash('sha256').update(protocol.canonical(policy)).digest('hex')},policy);
const at=(x,y)=>[[1,0,x],[0,1,y]];

function scene(t){
 const nodes=new Map(),page={id:'page',type:'PAGE',name:'Synthetic',children:[],selection:[]};nodes.set(page.id,page);
 function add(parent,id,type,props={}){
  const n=Object.assign({id,type,name:id,parent,visible:true,opacity:1,width:100,height:24,absoluteTransform:at(0,0)},props);
  if(type!=='TEXT'&&type!=='RECTANGLE'){
   n.children=[];n.findAll=fn=>{const all=[];function visit(p){for(const c of p.children||[]){if(fn(c))all.push(c);visit(c);}}visit(n);return all;};
  }
  if(parent)parent.children.push(n);nodes.set(id,n);return n;
 }
 const root=add(page,'screen','FRAME',{name:'Контроль',width:800.4,height:600,opacity:0.834,absoluteTransform:at(1000,500)});
 const late=add(root,'late','TEXT',{name:'Caption',characters:'Для кого',absoluteTransform:at(1040,700)});
 const early=add(root,'early','TEXT',{name:'Description',characters:'  В\u00a0банк\n',absoluteTransform:at(1024,540)});
 const hidden=add(root,'hidden-parent','FRAME',{visible:false});add(hidden,'hidden-text','TEXT',{name:'Caption',characters:'Скрыто',absoluteTransform:at(1000,500)});
 // The original collector flags visible Scrim even at zero opacity; the legacy reader does not.
 add(root,'scrim','RECTANGLE',{name:'Scrim',opacity:0,width:800,height:600});
 const set={id:'library-set',type:'COMPONENT_SET',name:'[D] Button',parent:page};
 const main={id:'library-main',type:'COMPONENT',name:'Size=56',key:'c'.repeat(40),remote:true,parent:set,children:[],variantProperties:{Size:'56'}};
 const instance=add(root,'button','INSTANCE',{name:'Переименованная кнопка',opacity:0.333,componentProperties:{Size:{type:'VARIANT',value:'56'}},getMainComponentAsync:async()=>main});
 const label=add(instance,'label','TEXT',{name:'Label',characters:'Продолжить',absoluteTransform:at(1200,600)});
 page.selection=[root];
 const api={currentPage:page,root:{name:'Fixture'},fileKey:'synthetic-file',editorType:'figma',mixed:Symbol('mixed'),getNodeByIdAsync:async id=>nodes.get(id)||null,
  base64Encode:bytes=>Buffer.from(bytes).toString('base64'),viewport:{scrollAndZoomIntoView(){}}};
 globalThis.figma=api;t.after(()=>delete globalThis.figma);
 return {api,page,root,early,late,label,instance,nodes,add};
}

async function capture(t,f,onStart,{canMutate=false,onReadData,nativeScreenRead=false}={}){
 const messages=[];let port;
 port=mod.exports.createV3NativePort({pluginVersion:'fixture',readRevision:()=>0,isUnavailable:()=>false,canMutate:()=>canMutate,onBusy(){},onMutation(){},post(message){
  messages.push(message);
  if(message.type==='v3-audit-data-request')queueMicrotask(()=>{
   onReadData?.(message);
   port.accept(Object.assign({type:'v3-audit-data-response',schemaVersion:transport.VERSION,requestId:message.requestId,ownerRequestId:message.ownerRequestId},message.operation==='manifest'?{result:manifest}:{error:'AUDIT_DATA_UNAVAILABLE'}));
  });
 }});t.after(()=>port.close());
 function send(type,requestId,extra={}){port.accept(Object.assign({type,schemaVersion:transport.BRIDGE,requestId},extra));}
 async function until(predicate){const end=Date.now()+4000;while(!messages.some(predicate)){assert(Date.now()<end,'Native capture did not finish');await new Promise(setImmediate);}return messages.find(predicate);}
 send('v3-audit-run','capture',Object.assign({kind:'texts',channel:'Desktop',pageType:null,shellAuditEnabled:false},nativeScreenRead?{nativeScreenRead:true}:{}));
 onStart?.(send);
 const reply=await until(m=>['v3-audit-result','v3-audit-error','v3-audit-cancelled'].includes(m.type));
 return {reply,send,until,messages,port};
}

test('ordinary texts collect protection inline and defer full visual reads until an owned PNG request',async t=>{
 const f=scene(t);f.nodes.get('scrim').name='Decoration';let properties=0,paints=0,exports=0;
 const decoration=f.add(f.root,'decoration','INSTANCE',{name:'Decoration',getMainComponentAsync:async()=>{throw Error('text-free component identity is irrelevant');}});
 Object.defineProperty(decoration,'componentProperties',{get(){properties++;return{};}});
 Object.defineProperty(decoration,'fills',{get(){paints++;return[];}});
 f.root.exportAsync=async()=>{exports++;return Buffer.from(png,'base64');};
 const c=await capture(t,f,undefined,{nativeScreenRead:true});assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 assert.equal(properties,0,'capture must not pre-walk a component with no text');
 assert.equal(paints,0,'capture must not prepare an unused visual fingerprint');assert.equal(exports,0);
 const target=c.reply.result.textTargets.find(row=>row.nodeId===f.label.id);
 c.send('v3-audit-focus','inline-focus',{runId:'capture',focusActionId:target.focusActionId});
 assert.equal((await c.until(m=>m.requestId==='inline-focus')).type,'v3-audit-operation-result');
 c.send('v3-audit-read-screens','lazy-png',{runId:'capture',scopeIds:[f.root.id]});
 const image=await c.until(m=>m.requestId==='lazy-png');assert.equal(image.type,'v3-audit-operation-result',image.code);
 assert.equal(image.textScreens[0].image,'data:image/png;base64,'+png);assert.equal(exports,1);assert(paints>0);
});

test('inline protection detects silent text insertion inside an initially text-free branch',async t=>{
 const f=scene(t);f.nodes.get('scrim').name='Decoration';const branch=f.add(f.root,'empty-branch','FRAME',{name:'Decoration'});
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 f.add(branch,'new-text','TEXT',{characters:'New content',absoluteTransform:at(1030,560)});
 c.send('v3-audit-verify','inserted',{runId:'capture'});
 assert.equal((await c.until(m=>m.requestId==='inserted')).code,'AUDIT_SOURCE_CHANGED');
});

test('inline protection refuses text edited during original component resolution',async t=>{
 const f=scene(t),read=f.instance.getMainComponentAsync;let calls=0;
 f.instance.getMainComponentAsync=async()=>{if(++calls===1)f.label.characters='Changed while reading';return read();};
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-error');assert.equal(c.reply.code,'AUDIT_SOURCE_CHANGED');
});

test('inline protection refuses a newly visible text even before its notification arrives',async t=>{
 const f=scene(t),read=f.instance.getMainComponentAsync;let calls=0;
 f.instance.getMainComponentAsync=async()=>{if(++calls===1)f.nodes.get('hidden-parent').visible=true;return read();};
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-error');assert.equal(c.reply.code,'AUDIT_SOURCE_CHANGED');
});

for(const hiddenSelf of [false,true])test('hidden text is protected without reading its content: '+(hiddenSelf?'own visibility':'parent visibility'),async t=>{
 const f=scene(t);f.nodes.get('scrim').name='Decoration';let reads=0;
 if(hiddenSelf){f.nodes.get('hidden-parent').visible=true;f.nodes.get('hidden-text').visible=false;}
 Object.defineProperty(f.nodes.get('hidden-text'),'characters',{get(){reads++;throw Error('hidden content must not be read');}});
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-result',c.reply.code);assert.equal(reads,0);
 f.nodes.get(hiddenSelf?'hidden-text':'hidden-parent').visible=true;c.send('v3-audit-verify','visible-boundary',{runId:'capture'});
 assert.equal((await c.until(m=>m.requestId==='visible-boundary')).code,'AUDIT_SOURCE_CHANGED');assert.equal(reads,0);
});

test('a first requested PNG checks original text coordinates and refuses moved content before exporting',async t=>{
 const f=scene(t);f.nodes.get('scrim').name='Decoration';let exports=0;f.root.exportAsync=async()=>{exports++;return Buffer.from(png,'base64');};
 const c=await capture(t,f,undefined,{nativeScreenRead:true});assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 f.label.absoluteTransform=at(1240,600);
 c.send('v3-audit-read-screens','moved-content',{runId:'capture',scopeIds:[f.root.id]});
 assert.equal((await c.until(m=>m.requestId==='moved-content')).code,'AUDIT_SOURCE_CHANGED');assert.equal(exports,0);
});

for(const [name,change]of [
 ['text',f=>{f.label.characters='Changed during export';}],
 ['visual content',f=>{f.nodes.get('scrim').width+=10;}],
 ['page',f=>{f.api.currentPage={id:'other-page'};}],
 ['file',f=>{f.api.fileKey='other-file';}],
])test('a requested PNG refuses '+name+' changed during export',async t=>{
 const f=scene(t);f.nodes.get('scrim').name='Decoration';
 f.root.exportAsync=async()=>{change(f);return Buffer.from(png,'base64');};
 const c=await capture(t,f,undefined,{nativeScreenRead:true});assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 c.send('v3-audit-read-screens','changed-png',{runId:'capture',scopeIds:[f.root.id]});
 const reply=await c.until(m=>m.requestId==='changed-png');assert.equal(reply.code,'AUDIT_SOURCE_CHANGED');assert.equal(reply.textScreens,undefined);
});

test('cancelling a requested PNG discards its late image',async t=>{
 const f=scene(t);f.nodes.get('scrim').name='Decoration';let release,started;
 const exporting=new Promise(resolve=>{started=resolve;});
 f.root.exportAsync=()=>new Promise(resolve=>{release=resolve;started();});
 const c=await capture(t,f,undefined,{nativeScreenRead:true});assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 c.send('v3-audit-read-screens','cancelled-png',{runId:'capture',scopeIds:[f.root.id]});await exporting;
 c.send('v3-audit-cancel','cancelled-png');release(Buffer.from(png,'base64'));
 const reply=await c.until(m=>m.requestId==='cancelled-png');assert.equal(reply.type,'v3-audit-operation-cancelled');assert.equal(reply.textScreens,undefined);
 await new Promise(setImmediate);
 assert(!c.messages.some(m=>m.requestId==='cancelled-png'&&m.type==='v3-audit-operation-result'));
});

test('changes outside the collected roots do not disable inline text verification or focus',async t=>{
 const f=scene(t);f.nodes.get('scrim').name='Decoration';const outside=f.add(f.page,'outside','TEXT',{characters:'Other screen'});
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 outside.characters='Changed outside';c.port.observeChange({nodeChanges:[{type:'PROPERTY_CHANGE',id:outside.id,node:outside,properties:['characters']}]});await new Promise(setImmediate);
 c.send('v3-audit-verify','outside-verify',{runId:'capture'});assert.equal((await c.until(m=>m.requestId==='outside-verify')).type,'v3-audit-operation-result');
 c.send('v3-audit-focus','outside-focus',{runId:'capture',focusActionId:c.reply.result.textTargets[0].focusActionId});
 assert.equal((await c.until(m=>m.requestId==='outside-focus')).type,'v3-audit-operation-result');
});

test('ordinary card bridge uses the original collector and keeps actionable node/context identities',async t=>{
 const f=scene(t),c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 const expected=JSON.parse(await collectTexts(f.api,[f.root.id])).screens[0],report=c.reply.result.textReport;
 assert.deepEqual(report.facts.scopes,[{nodeId:expected.id,name:expected.name,width:expected.width,overlay:expected.overlay}]);
 assert.deepEqual(report.facts.texts.map(row=>[row.node.id,row.node.name,row.text,row.effectiveOpacity,row.documentOrder]),expected.texts.map((row,index)=>[row.node,row.layer,row.text,row.opacity,index]));
 assert.deepEqual(report.facts.texts.map(row=>[row.x,row.y]),expected.texts.map(row=>[row.x,row.y]));
 assert.equal(report.facts.overlayScreens,undefined);
 const label=report.facts.texts.find(row=>row.node.id==='label');
 assert.equal(label.owner.componentName,'[D] Button');assert.equal(label.owner.componentKey,'c'.repeat(40));
 assert.deepEqual(label.componentPath.map(p=>p.nodeId),['button','label']);
 assert(!report.facts.texts.some(row=>row.node.id==='hidden-text'));
 const targets=c.reply.result.textTargets;assert.equal(targets.length,expected.texts.length);
 const target=targets.find(row=>row.nodeId==='label');assert(target);
 c.send('v3-audit-focus','focus',{runId:'capture',focusActionId:target.focusActionId});
 assert.equal((await c.until(m=>m.requestId==='focus')).type,'v3-audit-operation-result');
 c.send('v3-audit-verify','verify',{runId:'capture'});
 assert.equal((await c.until(m=>m.requestId==='verify')).type,'v3-audit-operation-result');
 const proxy=require(process.env.APOLLO_UX_WRITER_CAPTURE_VALIDATOR||'../../../services/apollo-proxy/src/skills/ux-writer');
 assert.equal(proxy.validateCapture(report),null);
});

test('normal UX capture exports the exact overlay screen even if selection moves',async t=>{
 const f=scene(t),plain=f.add(f.page,'other','FRAME');
 f.add(plain,'normal-text','TEXT',{characters:'Доступно'});
 f.page.selection=[f.root,plain];
 const exports=[];
 plain.exportAsync=async()=>{exports.push('wrong');return Buffer.from(png,'base64');};
 f.root.exportAsync=async options=>{exports.push(options.format);f.page.selection=[plain];return Buffer.from(png,'base64');};
 const {reply}=await capture(t,f);
 assert.equal(reply.type,'v3-audit-result',reply.code);
 const report=reply.result.textReport;
 assert.deepEqual(exports,['PNG']);
 assert.deepEqual(report.facts.overlayScreens,[{scopeNodeId:f.root.id,image:'data:image/png;base64,'+png}]);
 assert.deepEqual(report.facts.scopes.map(scope=>[scope.nodeId,scope.overlay]),[[f.root.id,true],[plain.id,false]]);
 assert.deepEqual(report.facts.texts.filter(row=>row.scopeNodeId===f.root.id).map(row=>[row.x,row.y]),[[24,40],[200,100],[40,200]]);
 assert.ok(!report.facts.texts.some(row=>Object.hasOwn(row,'bounds')));
 const proxy=require(process.env.APOLLO_UX_WRITER_CAPTURE_VALIDATOR||'../../../services/apollo-proxy/src/skills/ux-writer');
 assert.equal(proxy.validateCapture(report),null);
});

test('unavailable overlay PNG keeps the original text and scope available',async t=>{
 const f=scene(t);
 f.root.exportAsync=async()=>Uint8Array.of(1,2,3);
 const {reply}=await capture(t,f);
 assert.equal(reply.type,'v3-audit-result',reply.code);
 assert.equal(reply.result.textReport.facts.overlayScreens,undefined);
 assert.equal(reply.result.textReport.facts.scopes[0].overlay,true);
 assert.equal(reply.result.textReport.facts.texts.length,3);
});

for(const [name,change]of [
 ['scrim geometry',f=>{f.nodes.get('scrim').width+=10;}],
 ['text coordinates',f=>{f.early.absoluteTransform=at(1050,540);}],
 ['file identity',f=>{f.api.fileKey='other-file';}],
 ['page identity',f=>{f.api.currentPage={id:'other-page'};}],
])test('normal UX drops a screenshot if '+name+' changes during export',async t=>{
 const f=scene(t);
 f.root.exportAsync=async()=>{change(f);return Buffer.from(png,'base64');};
 const c=await capture(t,f);
 assert.equal(c.reply.type,'v3-audit-error');
 assert.equal(c.reply.code,'AUDIT_SOURCE_CHANGED');
 assert.ok(!c.messages.some(message=>message.type==='v3-audit-result'));
});

test('a late UX screenshot cannot publish after Stop',async t=>{
 const f=scene(t);
 let send,release;
 f.root.exportAsync=()=>new Promise(resolve=>{release=resolve;send('v3-audit-cancel','capture');});
 const c=await capture(t,f,value=>{send=value;});
 assert.equal(c.reply.type,'v3-audit-cancelled');
 release(Buffer.from(png,'base64'));
 await new Promise(setImmediate);
 assert.ok(!c.messages.some(message=>message.type==='v3-audit-result'));
});

for(const failedRead of ['capture','verify'])test('readable nested text and overlay survive optional write metadata failure during '+failedRead,async t=>{
 const f=scene(t);
 let readable=failedRead==='verify',manifestReads=0;
 Object.defineProperty(f.label,'componentPropertyReferences',{get(){
  if(!readable)throw Error('synthetic private getter failure');
  return {characters:'Text#synthetic'};
 }});
 f.root.exportAsync=async()=>Buffer.from(png,'base64');
 const c=await capture(t,f,undefined,{canMutate:true,onReadData(message){
  if(failedRead==='verify'&&message.operation==='manifest'&&++manifestReads===2)readable=false;
 }});
 assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 assert.equal(c.reply.result.textReport.facts.overlayScreens[0].scopeNodeId,f.root.id);
 const label=c.reply.result.textReport.facts.texts.find(row=>row.node.id===f.label.id);
 assert.equal(label.text,'Продолжить');
 const target=c.reply.result.textTargets.find(row=>row.nodeId===f.label.id);
 assert.ok(target);
 readable=true;
 c.send('v3-audit-verify','typed-verify',{runId:'capture'});
 assert.equal((await c.until(m=>m.requestId==='typed-verify')).type,'v3-audit-operation-result');
 c.send('v3-audit-text-replace','unsafe-edit',{runId:'capture',replacements:[{focusActionId:target.focusActionId,before:label.text,after:'Далее'}]});
 const declined=await c.until(m=>m.requestId==='unsafe-edit');
 assert.equal(declined.code,'AUDIT_ACTION_SOURCE_CHANGED');
 assert.equal(declined.sourceChange.reason,'node-unreadable');
 assert.deepEqual(declined.sourceChange.fields,['componentPropertyReferences']);
 assert.equal(f.label.characters,'Продолжить');
});

for(const failedRead of ['capture','data'])test('unreadable instance properties keep original texts but refuse replacement in that branch during '+failedRead,async t=>{
 const f=scene(t),properties=f.instance.componentProperties;
 let readable=failedRead==='data';
 Object.defineProperty(f.instance,'componentProperties',{get(){
  if(!readable)throw Error('synthetic private component properties failure');
  return properties;
 }});
 const c=await capture(t,f,undefined,{canMutate:true,onReadData(message){
  if(failedRead==='data'&&message.operation==='manifest')readable=false;
 }});
 assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 const report=c.reply.result.textReport,label=report.facts.texts.find(row=>row.node.id===f.label.id);
 assert.equal(label.text,'Продолжить');
 assert.equal(label.owner.componentName,'[D] Button');
 assert.equal(label.owner.variantProperties,null);
 assert.ok(report.facts.texts.some(row=>row.node.id===f.early.id));
 const proxy=require(process.env.APOLLO_UX_WRITER_CAPTURE_VALIDATOR||'../../../services/apollo-proxy/src/skills/ux-writer');
 assert.equal(proxy.validateCapture(report),null);
 readable=true;
 c.send('v3-audit-verify','still-readable',{runId:'capture'});
 assert.equal((await c.until(m=>m.requestId==='still-readable')).type,'v3-audit-operation-result');
 const target=c.reply.result.textTargets.find(row=>row.nodeId===f.label.id);
 c.send('v3-audit-text-replace','unsafe-parent-edit',{runId:'capture',replacements:[{focusActionId:target.focusActionId,before:label.text,after:'Далее'}]});
 const declined=await c.until(m=>m.requestId==='unsafe-parent-edit');
 assert.equal(declined.code,'AUDIT_ACTION_SOURCE_CHANGED');
 assert.equal(declined.sourceChange.nodeId,f.instance.id);
 assert.deepEqual(declined.sourceChange.fields,['componentProperties']);
 assert.equal(f.label.characters,'Продолжить');
 assert.ok(!c.messages.some(m=>m.requestId==='unsafe-parent-edit'&&m.type==='v3-audit-operation-result'));
});

test('required visibility failure identifies the property at the native publish barrier',async t=>{
 const f=scene(t);
 let manifestReads=0;
 const c=await capture(t,f,undefined,{onReadData(message){
  if(message.operation==='manifest'&&++manifestReads===2)Object.defineProperty(f.label,'visible',{get(){throw Error('synthetic private visibility failure');}});
 }});
 assert.equal(c.reply.type,'v3-audit-error');
 assert.equal(c.reply.code,'AUDIT_SOURCE_CHANGED');
 assert.equal(c.reply.sourceChange.reason,'node-unreadable');
 assert.deepEqual(c.reply.sourceChange.fields,['visible']);
 const terminal=c.reply.trace.events.find(event=>event.event==='capture-terminal');
 assert.equal(terminal.stage,'publish');
 assert.equal(terminal.reason,'node-unreadable');
 assert.deepEqual(terminal.fields,['visible']);
});

test('ordinary card refuses a selected TEXT safely instead of silently using the legacy collector',async t=>{
 const f=scene(t);f.page.selection=[f.early];const c=await capture(t,f);
 assert.equal(c.reply.type,'v3-audit-error');assert.equal(c.reply.code,'AUDIT_SELECTION_REQUIRED');
 assert(!c.messages.some(m=>m.type==='v3-audit-result'));
});

test('original adapter preserves empty text and deduplicates overlapping selection IDs',async t=>{
 const f=scene(t);const empty={id:'empty',type:'TEXT',name:'Caption',parent:f.root,visible:true,opacity:1,characters:'',absoluteTransform:at(1000,510)};
 f.root.children.push(empty);f.nodes.set(empty.id,empty);
 const scopes=[];
 const facts=await mod.exports.collectApolloTextFacts([f.root,f.instance],n=>n.name,async()=>null,()=>{},undefined,scopes,true);
 assert.equal(facts.find(row=>row.node.id==='empty').text,'');
 assert.equal(facts.filter(row=>row.node.id==='label').length,1);
 assert.equal(facts.find(row=>row.node.id==='label').scopeNodeId,f.root.id);
 assert.deepEqual(scopes.map(s=>s.nodeId),['screen','button']);
 assert.deepEqual(facts.map(row=>row.node.id),['empty','early','label','late']);
});

test('original adapter does not turn a missing main component into a loss of a readable text',async t=>{
 const f=scene(t);f.instance.getMainComponentAsync=async()=>{throw Error('Unavailable main component');};
 const facts=await mod.exports.collectApolloTextFacts([f.root],n=>n.name,async()=>null,()=>{},undefined,[],true);
 assert.equal(facts.find(row=>row.node.id==='label').text,'Продолжить');
 assert.equal(facts.find(row=>row.node.id==='label').owner.componentKey,null);
});

test('source guard still refuses a stale capture after an asynchronous original component lookup',async t=>{
 const f=scene(t);let resume,start;const started=new Promise(resolve=>{start=resolve;});let changed=false;
 f.instance.getMainComponentAsync=()=>new Promise(resolve=>{resume=()=>resolve(null);start();});
 const result=mod.exports.collectApolloTextFacts([f.root],n=>n.name,async()=>null,()=>{if(changed)throw Error('AUDIT_SOURCE_CHANGED');},undefined,[],true);
 await started;changed=true;resume();await assert.rejects(result,/AUDIT_SOURCE_CHANGED/);
});
