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

async function capture(t,f,onStart,{canMutate=false,onReadData,nativeScreenRead=false,perScreenCapture=false}={}){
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
 send('v3-audit-run','capture',Object.assign({kind:'texts',channel:'Desktop',pageType:null,shellAuditEnabled:false},nativeScreenRead?{nativeScreenRead:true}:{},perScreenCapture?{perScreenCapture:true}:{}));
 onStart?.(send);
 const reply=await until(m=>['v3-audit-result','v3-audit-error','v3-audit-cancelled'].includes(m.type));
 return {reply,send,until,messages,port};
}

function sectionScene(t){
 const f=scene(t),section=f.add(f.page,'section','SECTION',{name:'Screen collection',width:3000});
 f.page.children=f.page.children.filter(node=>node!==f.root);f.root.parent=section;section.children.push(f.root);
 const group=f.add(section,'screen-group','GROUP'),nested=f.add(group,'nested-section','SECTION');
 const plain=f.add(nested,'plain','FRAME',{name:'Ordinary screen',width:390});
 const plainText=f.add(plain,'plain-text','TEXT',{name:'Title',characters:'Next screen',absoluteTransform:at(20,20)});
 f.page.selection=[section,f.root];return Object.assign(f,{section,plain,plainText,nested});
}

test('per-screen native discovery reads no text/component/PNG; final targets retain both screens, focus and replacement',async t=>{
 const f=sectionScene(t),reads=[],images=[];
 for(const root of [f.root,f.plain]){const find=root.findAll;root.findAll=predicate=>{reads.push(root.id);return find(predicate);};root.exportAsync=async()=>{images.push(root.id);return Buffer.from(png,'base64');};}
 let mainReads=0;const main=f.instance.getMainComponentAsync;f.instance.getMainComponentAsync=async()=>{mainReads++;return main();};
 const font={family:'Alfa',style:'Regular'};f.api.loadFontAsync=async()=>{};
 Object.assign(f.plainText,{fontName:font,hasMissingFont:false,getRangeAllFontNames(){return[font];},getStyledTextSegments(){return[{start:0,end:this.characters.length,fontName:font}];},
  insertCharacters(start,value){this.characters=this.characters.slice(0,start)+value+this.characters.slice(start);},deleteCharacters(start,end){this.characters=this.characters.slice(0,start)+this.characters.slice(end);}});
 const c=await capture(t,f,undefined,{nativeScreenRead:true,perScreenCapture:true,canMutate:true});
 assert.equal(c.reply.type,'v3-audit-result',c.reply.code);assert.equal(c.reply.result.dataId,null);
 assert.deepEqual(c.reply.result.deferredScopes.map(s=>s.nodeId),[f.root.id,f.plain.id]);
 assert.deepEqual(c.reply.result.textReport.facts.texts,[]);assert.deepEqual(reads,[]);assert.deepEqual(images,[]);assert.equal(mainReads,0);
 c.send('v3-audit-read-texts','screen-one',{runId:'capture',scopeIds:[f.root.id]});
 const first=await c.until(m=>m.requestId==='screen-one');assert.equal(first.type,'v3-audit-operation-result',first.code);
 assert.equal(first.textReadDiagnostic.scopeNodeId,f.root.id);assert(first.textReadDiagnostic.nativeOperationMs>=0);assert(first.textReadDiagnostic.timings.originalCollectionMs>=0);assert(first.textReadDiagnostic.timings.componentContextMs>=0);
 assert.equal(first.textCapture.status,'available');assert(first.textCapture.report.facts.texts.length);assert(!reads.includes(f.plain.id));assert.deepEqual(images,[f.root.id]);
 assert.deepEqual(first.capture.textTargets,[]);
 c.send('v3-audit-read-texts','screen-replay',{runId:'capture',scopeIds:[f.root.id]});assert.equal((await c.until(m=>m.requestId==='screen-replay')).code,'AUDIT_SCOPE_UNAVAILABLE');
 c.send('v3-audit-read-texts','screen-two',{runId:'capture',scopeIds:[f.plain.id]});
 const second=await c.until(m=>m.requestId==='screen-two');assert.equal(second.type,'v3-audit-operation-result',second.code);assert.equal(second.textCapture.status,'available');
 assert.deepEqual(second.textCapture.report.facts.scopes.map(s=>s.nodeId),[f.plain.id]);assert.deepEqual(images,[f.root.id]);
 assert.equal(second.capture.textReport.scan.finishedAt,second.textCapture.report.scan.finishedAt);
 assert.equal(second.capture.textReport.scan.startedAt,c.reply.result.textReport.scan.startedAt);
 assert.equal(second.capture.textReport.scan.durationMs,Date.parse(second.textCapture.report.scan.finishedAt)-Date.parse(c.reply.result.textReport.scan.startedAt));
 assert(second.capture.textReport.scan.durationMs>=second.textCapture.report.scan.durationMs);
 const targets=second.capture.textTargets;assert(targets.some(t=>t.nodeId===f.label.id));const target=targets.find(t=>t.nodeId===f.plainText.id);assert(target);
 c.send('v3-audit-focus','per-screen-focus',{runId:'capture',focusActionId:target.focusActionId});assert.equal((await c.until(m=>m.requestId==='per-screen-focus')).type,'v3-audit-operation-result');
 c.send('v3-audit-text-replace','per-screen-replace',{runId:'capture',replacements:[{focusActionId:target.focusActionId,before:'Next screen',after:'Following screen'}]});
 assert.equal((await c.until(m=>m.requestId==='per-screen-replace')).type,'v3-audit-operation-result');assert.equal(f.plainText.characters,'Following screen');
});

test('unreadable first screen discards unfinished read caches; next original capture and its final verification succeed',async t=>{
 const f=sectionScene(t);Object.defineProperty(f.early,'characters',{get(){throw TypeError('unreadable');}});
 const c=await capture(t,f,undefined,{nativeScreenRead:true,perScreenCapture:true});assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 c.send('v3-audit-read-texts','unreadable',{runId:'capture',scopeIds:[f.root.id]});const first=await c.until(m=>m.requestId==='unreadable');
 assert.equal(first.type,'v3-audit-operation-result',first.code);assert.equal(first.textReadDiagnostic.failure.operation,'read-characters');assert.equal(first.textReadDiagnostic.failure.nodeId,f.early.id);assert.equal(first.textCapture.status,'unavailable');assert.match(first.textCapture.reason,/read-characters/);
 c.send('v3-audit-read-texts','readable',{runId:'capture',scopeIds:[f.plain.id]});const next=await c.until(m=>m.requestId==='readable');
 assert.equal(next.type,'v3-audit-operation-result',next.code);assert.equal(next.textCapture.status,'available');assert.deepEqual(next.capture.textReport.facts.texts.map(t=>t.node.id),[f.plainText.id]);
 c.send('v3-audit-verify','readable-verify',{runId:'capture'});assert.equal((await c.until(m=>m.requestId==='readable-verify')).type,'v3-audit-operation-result');
});

for(const mode of ['cancel','stale'])test('per-screen late PNG cannot publish after '+mode,async t=>{
 const f=sectionScene(t);let release,entered=false;f.root.exportAsync=()=>{entered=true;return new Promise(resolve=>{release=()=>resolve(Buffer.from(png,'base64'));});};
 const c=await capture(t,f,undefined,{nativeScreenRead:true,perScreenCapture:true});assert.equal(c.reply.type,'v3-audit-result');
 c.send('v3-audit-read-texts','held-screen',{runId:'capture',scopeIds:[f.root.id]});
 const end=Date.now()+4000;while(!entered){assert(Date.now()<end);await new Promise(setImmediate);}
 if(mode==='cancel')c.send('v3-audit-cancel','held-screen');else c.port.invalidate('synthetic-change');
 const stopped=await c.until(m=>m.requestId==='held-screen');assert.equal(stopped.type,mode==='cancel'?'v3-audit-operation-cancelled':'v3-audit-operation-error');
 release();await new Promise(setImmediate);await new Promise(setImmediate);
 assert(!c.messages.some(m=>m.requestId==='held-screen'&&m.type==='v3-audit-operation-result'));
});

test('selected sections produce separate owned screens with independent overlay and focus',async t=>{
 const f=sectionScene(t),exports=[];f.root.exportAsync=async()=>{exports.push(f.root.id);return Buffer.from(png,'base64');};
 f.plain.exportAsync=async()=>{exports.push(f.plain.id);return Buffer.from(png,'base64');};
 const font={family:'Alfa',style:'Regular'};f.api.loadFontAsync=async()=>{};
 Object.assign(f.plainText,{fontName:font,fontSize:14,hasMissingFont:false,
  getRangeAllFontNames(){return[font];},getStyledTextSegments(){return[{start:0,end:this.characters.length,fontName:font}];},
  insertCharacters(start,value){this.characters=this.characters.slice(0,start)+value+this.characters.slice(start);},
  deleteCharacters(start,end){this.characters=this.characters.slice(0,start)+this.characters.slice(end);}});
 const c=await capture(t,f,undefined,{nativeScreenRead:true,canMutate:true});assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 const report=c.reply.result.textReport;
 assert.deepEqual(report.facts.scopes.map(row=>[row.nodeId,row.overlay]),[[f.root.id,true],[f.plain.id,false]]);
 assert.deepEqual(report.scan.selection.map(row=>row.nodeType),['FRAME','FRAME']);assert.deepEqual(exports,[f.root.id]);
 assert.equal(report.facts.texts.find(row=>row.node.id===f.plainText.id).scopeNodeId,f.plain.id);
 const target=c.reply.result.textTargets.find(row=>row.nodeId===f.plainText.id);
 c.send('v3-audit-focus','section-focus',{runId:'capture',focusActionId:target.focusActionId});
 assert.equal((await c.until(m=>m.requestId==='section-focus')).type,'v3-audit-operation-result');
 c.send('v3-audit-read-screens','owned-child-png',{runId:'capture',scopeIds:[f.plain.id]});
 assert.equal((await c.until(m=>m.requestId==='owned-child-png')).textScreens[0].scopeNodeId,f.plain.id);
 c.send('v3-audit-read-screens','section-is-not-screen',{runId:'capture',scopeIds:[f.section.id]});
 assert.equal((await c.until(m=>m.requestId==='section-is-not-screen')).code,'AUDIT_SCOPE_UNAVAILABLE');
 c.send('v3-audit-text-replace','section-replace',{runId:'capture',replacements:[{focusActionId:target.focusActionId,before:'Next screen',after:'Following screen'}]});
 assert.equal((await c.until(m=>m.requestId==='section-replace')).type,'v3-audit-operation-result');assert.equal(f.plainText.characters,'Following screen');
 c.send('v3-audit-focus','section-focus-after-edit',{runId:'capture',focusActionId:target.focusActionId});
 assert.equal((await c.until(m=>m.requestId==='section-focus-after-edit')).type,'v3-audit-operation-result');
});

test('section expansion keeps empty containers and hidden screens protected without collecting hidden text',async t=>{
 const f=sectionScene(t);f.nodes.get('scrim').name='Decoration';
 const empty=f.add(f.section,'empty-section','SECTION');
 const hidden=f.add(f.section,'hidden-screen','FRAME',{visible:false});
 const hiddenText=f.add(hidden,'never-read','TEXT');Object.defineProperty(hiddenText,'characters',{get(){throw Error('hidden content');}});
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 assert.deepEqual(c.reply.result.textReport.facts.scopes.map(row=>row.nodeId),[f.root.id,f.plain.id]);
 const added=f.add(empty,'new-screen','FRAME');c.port.observeChange({nodeChanges:[{type:'CREATE',id:added.id,node:added}]});
 c.send('v3-audit-verify','new-section-screen',{runId:'capture'});
 assert.equal((await c.until(m=>m.requestId==='new-section-screen')).code,'AUDIT_SOURCE_CHANGED');
});

test('an empty section does not become one fake screen',async t=>{
 const f=scene(t),empty=f.add(f.page,'empty-section','SECTION');f.page.selection=[empty];
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-error');assert.equal(c.reply.code,'AUDIT_SELECTION_REQUIRED');
});

test('an unreadable section visibility keeps operation and section ID in the same failure diagnostic',async t=>{
 const f=sectionScene(t);Object.defineProperty(f.section,'visible',{get(){throw Error('Permission denied: private section');}});
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-error');assert.equal(c.reply.failure.operation,'read-visible');
 assert.equal(c.reply.failure.nodeId,f.section.id);assert.equal(c.reply.failure.reason,'access-denied');
 assert(!JSON.stringify(c.reply.failure).includes('private section'));
});

test('showing an initially hidden screen invalidates a section capture before it can be used',async t=>{
 const f=sectionScene(t);f.nodes.get('scrim').name='Decoration';
 const hidden=f.add(f.section,'hidden-screen','FRAME',{visible:false});f.add(hidden,'hidden-value','TEXT',{characters:'Hidden value'});
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 hidden.visible=true;c.port.observeChange({nodeChanges:[{type:'PROPERTY_CHANGE',id:hidden.id,node:hidden,properties:['visible']}]});
 c.send('v3-audit-verify','screen-became-visible',{runId:'capture'});
 assert.equal((await c.until(m=>m.requestId==='screen-became-visible')).code,'AUDIT_SOURCE_CHANGED');
});

test('a missing overlay PNG does not remove the other screens in a selected section',async t=>{
 const f=sectionScene(t);f.root.exportAsync=async()=>Uint8Array.of(1,2,3);
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 assert.equal(c.reply.result.textReport.facts.scopes.find(row=>row.nodeId===f.plain.id).overlay,false);
 assert.equal(c.reply.result.textReport.facts.texts.find(row=>row.node.id===f.plainText.id).scopeNodeId,f.plain.id);
 assert.deepEqual(c.reply.trace.events.filter(row=>row.event==='screen-image-unavailable').map(row=>row.scopeNodeId),[f.root.id]);
});

test('an unavailable PNG keeps its precise reason in native and compact diagnostics without failing text capture',async t=>{
 const f=scene(t);f.root.exportAsync=async()=>Uint8Array.of(1,2,3);
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 assert.equal(c.reply.result.textReport.facts.texts.length,3);assert.equal(c.reply.result.textReport.facts.overlayScreens,undefined);
 const warning=c.reply.trace.events.find(row=>row.event==='screen-image-unavailable');
 assert.equal(warning.scopeNodeId,f.root.id);assert.equal(warning.operation,'image-export');assert.equal(warning.reason,'invalid-png');
 const {safeTrace}=require('../src/skills/shared/editorial-diagnostics');
 assert.equal(safeTrace(c.reply.trace).events.find(row=>row.event==='screen-image-unavailable').reason,'invalid-png');
});

test('a screen without native PNG export records export-unavailable',async t=>{
 const f=scene(t),c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 const warning=c.reply.trace.events.find(row=>row.event==='screen-image-unavailable');
 assert.equal(warning.scopeNodeId,f.root.id);assert.equal(warning.reason,'export-unavailable');
});

test('PNG ignores unavailable decorative paint properties instead of inventing a visual-proof failure',async t=>{
 const f=scene(t);let exports=0;f.root.exportAsync=async()=>{exports++;return Buffer.from(png,'base64');};
 Object.defineProperty(f.root,'fills',{get(){throw Error('Permission denied: private content');}});
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-result',c.reply.code);assert.equal(exports,1);
 assert.equal(c.reply.result.textReport.facts.overlayScreens[0].image,'data:image/png;base64,'+png);
 assert(!c.reply.trace.events.some(row=>row.event==='screen-image-unavailable'));assert(!JSON.stringify(c.reply.trace).includes('private content'));
});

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
 assert.equal(image.textScreens[0].image,'data:image/png;base64,'+png);assert.equal(exports,1);assert.equal(paints,0,'PNG must not traverse rendered properties');
});

test('PNG proof never expands component source/write metadata on visible descendants',async t=>{
 const f=scene(t);f.nodes.get('scrim').name='Decoration';let metadataReads=0;
 const decoration=f.add(f.root,'source-only-metadata','INSTANCE',{getMainComponentAsync:async()=>{throw Error('unused main');}});
 for(const field of ['componentProperties','componentPropertyDefinitions','componentPropertyReferences','overrides','variantProperties','key','remote','detachedInfo']){
  Object.defineProperty(decoration,field,{get(){metadataReads++;throw Error('Source metadata is unavailable');}});
 }
 f.root.exportAsync=async()=>Buffer.from(png,'base64');
 const c=await capture(t,f,undefined,{nativeScreenRead:true});assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 c.send('v3-audit-read-screens','rendered-png',{runId:'capture',scopeIds:[f.root.id]});
 const image=await c.until(m=>m.requestId==='rendered-png');
 assert.equal(image.type,'v3-audit-operation-result',image.code);assert.equal(image.textScreens[0].image,'data:image/png;base64,'+png);
 assert.equal(metadataReads,0);assert(!image.trace.events.some(row=>row.event==='screen-image-unavailable'));
});

for(const [field,value]of [['fills',[{type:'SOLID',color:{r:1,g:0,b:0}}]],['fontSize',30],['opacity',0.4]])
test('PNG does not inspect unrelated '+field+' but still protects collected opacity',async t=>{
 const f=scene(t);f.nodes.get('scrim').name='Decoration';
 f.label[field]=field==='fills'?[]:field==='fontSize'?14:1;
 f.root.exportAsync=async()=>{f.label[field]=value;return Buffer.from(png,'base64');};
 const c=await capture(t,f,undefined,{nativeScreenRead:true});assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 c.send('v3-audit-read-screens','changed-render',{runId:'capture',scopeIds:[f.root.id]});
 const reply=await c.until(m=>m.requestId==='changed-render');if(field==='opacity'){assert.equal(reply.code,'AUDIT_SOURCE_CHANGED');assert.equal(reply.textScreens,undefined);}else{assert.equal(reply.type,'v3-audit-operation-result',reply.code);assert.equal(reply.textScreens[0].image,'data:image/png;base64,'+png);}
});

function reviewScene(t){
 const f=scene(t);f.nodes.get('scrim').name='Decoration';
 f.bounds=()=>{for(const n of f.nodes.values())if(n.type!=='PAGE')Object.defineProperty(n,'absoluteBoundingBox',{
  configurable:true,get(){return{x:this.absoluteTransform[0][2],y:this.absoluteTransform[1][2],width:this.width,height:this.height};},
 });};
 f.bounds();return f;
}
function legacyScope(f,roots,facts){
 const {captureFlow}=require('../src/skills/task-passport/native'),{reviewScope}=require('../src/skills/text-reviewer/protocol');
 const capture=captureFlow(f.api,{selection:roots,review:true,rawReview:true});
 return reviewScope(capture,'ab',value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex'),facts);
}
for(const [name,x,y,kept]of [['inside',1030,560,true],['below',1030,1200,false],['left',800,550,false],['right',1900,550,false],['above',1030,400,false],['touching-right',1800.4,550,false],['partial-right',1799.4,550,true],['partial-left',901,550,true],['partial-top',1030,477,true],['partial-bottom',1030,1099,true]])
test('frame boundary filter '+name+' preserves intersecting text verbatim',async t=>{
 const f=reviewScene(t),text=f.add(f.root,'boundary-text','TEXT',{name:'Caption',characters:'Полный\u00a0текст за границей',absoluteTransform:at(x,y)});f.bounds();
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 const row=c.reply.result.textReport.facts.texts.find(row=>row.node.id===text.id),target=c.reply.result.textTargets.find(row=>row.nodeId===text.id);
 assert.equal(!!row,kept);assert.equal(!!target,kept);
 if(kept)assert.equal(row.text,text.characters);
 const filter=c.reply.result.frameTextScopes[0];assert.equal(filter.excludedNodeIds.includes(text.id),!kept);
 if(!kept){c.send('v3-audit-verify','crop-proof',{runId:'capture'});assert.equal((await c.until(m=>m.requestId==='crop-proof')).reviewScope,undefined);}
});
for(const mode of ['null','invalid','throw'])test('unknown text bounds are retained with an explicit diagnostic: '+mode,async t=>{
 const f=reviewScene(t);Object.defineProperty(f.label,'absoluteBoundingBox',{configurable:true,get(){if(mode==='throw')throw Error('private failure');return mode==='null'?null:{x:NaN,y:0,width:10,height:10};}});
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 assert(c.reply.result.textReport.facts.texts.some(row=>row.node.id===f.label.id));
 assert.deepEqual(c.reply.result.frameTextScopes[0].uncertainGeometry,[{nodeId:f.label.id,reason:mode==='null'?'bounds-unavailable':mode==='throw'?'bounds-read-failed':'bounds-invalid'}]);
 assert(!JSON.stringify(c.reply.result.frameTextScopes).includes('private failure'));
});
test('moving an excluded text into the frame silently still refuses an old replacement',async t=>{
 const f=reviewScene(t),font={family:'Alfa',style:'Regular'};f.api.loadFontAsync=async()=>{};
 Object.assign(f.label,{fontName:font,fontSize:14,hasMissingFont:false,getRangeAllFontNames(){return[font];},getStyledTextSegments(){return[{start:0,end:this.characters.length,fontName:font}];},insertCharacters(start,value){this.characters=this.characters.slice(0,start)+value+this.characters.slice(start);},deleteCharacters(start,end){this.characters=this.characters.slice(0,start)+this.characters.slice(end);}});
 const outside=f.add(f.root,'outside-text','TEXT',{characters:'Снаружи',absoluteTransform:at(1030,1200)});f.bounds();
 const c=await capture(t,f,undefined,{canMutate:true});assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 assert(c.reply.result.frameTextScopes[0].excludedNodeIds.includes(outside.id));outside.absoluteTransform=at(1030,560);
 const target=c.reply.result.textTargets.find(row=>row.nodeId===f.label.id);
 c.send('v3-audit-text-replace','moved-inside',{runId:'capture',replacements:[{focusActionId:target.focusActionId,before:'Продолжить',after:'Далее'}]});
 const reply=await c.until(m=>m.requestId==='moved-inside');assert.equal(reply.type,'v3-audit-operation-error');assert.equal(reply.mutationStarted,false);assert.equal(f.label.characters,'Продолжить');
});
for(const externalResize of [false,true])test('auto-sized replacement advances only its own bounds: '+externalResize,async t=>{
 const f=reviewScene(t),font={family:'Alfa',style:'Regular'};f.api.loadFontAsync=async()=>{};
 for(const node of [f.label,f.early])Object.assign(node,{fontName:font,fontSize:14,hasMissingFont:false,
  getRangeAllFontNames(){return[font];},getStyledTextSegments(){return[{start:0,end:this.characters.length,fontName:font}];},
  insertCharacters(start,value){this.characters=this.characters.slice(0,start)+value+this.characters.slice(start);},
  deleteCharacters(start,end){this.characters=this.characters.slice(0,start)+this.characters.slice(end);}});
 Object.defineProperty(f.label,'width',{get(){return this.characters.length*10;}});
 const c=await capture(t,f,undefined,{canMutate:true});assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 const target=id=>c.reply.result.textTargets.find(row=>row.nodeId===id).focusActionId;
 c.send('v3-audit-text-replace','auto-size-first',{runId:'capture',replacements:[{focusActionId:target(f.label.id),before:'Продолжить',after:'Далее'}]});
 assert.equal((await c.until(m=>m.requestId==='auto-size-first')).type,'v3-audit-operation-result');assert.equal(f.label.width,50);
 if(externalResize)f.late.width+=20;
 const before=f.early.characters;
 c.send('v3-audit-text-replace','auto-size-next',{runId:'capture',replacements:[{focusActionId:target(f.early.id),before,after:'В банк'}]});
 const reply=await c.until(m=>m.requestId==='auto-size-next');
 if(externalResize){assert.equal(reply.type,'v3-audit-operation-error');assert.equal(reply.mutationStarted,false);assert.equal(f.early.characters,before);}
 else{assert.equal(reply.type,'v3-audit-operation-result');assert.equal(f.early.characters,'В банк');}
});
test('each screen filters against its own world bounds including a negative canvas origin',async t=>{
 const f=reviewScene(t);f.root.absoluteTransform=at(-1000,-500);
 for(const node of [f.early,f.late,f.label])node.absoluteTransform=at(node.absoluteTransform[0][2]-2000,node.absoluteTransform[1][2]-1000);
 const second=f.add(f.page,'other-screen','FRAME',{width:375,height:600,absoluteTransform:at(0,0)});
 f.add(second,'own-text','TEXT',{characters:'Второй экран',absoluteTransform:at(20,20)});
 f.add(f.root,'foreign-geometry','TEXT',{characters:'Потомок первого за границами',absoluteTransform:at(20,20)});f.page.selection=[f.root,second];f.bounds();
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 assert(c.reply.result.textReport.facts.texts.some(row=>row.node.id==='own-text'&&row.scopeNodeId===second.id));
 assert(!c.reply.result.textReport.facts.texts.some(row=>row.node.id==='foreign-geometry'));
 assert.deepEqual(c.reply.result.frameTextScopes.map(row=>row.excludedNodeIds),[['foreign-geometry'],[]]);
});

for(const mode of ['ordinary','two screens','zero opacity','empty text','own replacement'])
test('protected reviewScope matches the legacy consumer: '+mode,async t=>{
 const f=reviewScene(t);let roots=[f.root];
 if(mode==='two screens'){
  const other=f.add(f.page,'second-screen','FRAME',{width:390});f.add(other,'second-text','TEXT',{characters:'Second screen'});roots.push(other);
 }
 if(mode==='zero opacity')f.label.opacity=0;
 if(mode==='empty text')f.label.characters=' \n';
 if(mode==='own replacement'){
  const font={family:'Alfa',style:'Regular'};f.api.loadFontAsync=async()=>{};
  Object.assign(f.label,{fontName:font,fontSize:14,hasMissingFont:false,
   getRangeAllFontNames(){return[font];},getStyledTextSegments(){return[{start:0,end:this.characters.length,fontName:font}];},
   insertCharacters(start,value){this.characters=this.characters.slice(0,start)+value+this.characters.slice(start);},
   deleteCharacters(start,end){this.characters=this.characters.slice(0,start)+this.characters.slice(end);}});
 }
 f.page.selection=roots;f.bounds();
 const c=await capture(t,f,undefined,{nativeScreenRead:true,canMutate:mode==='own replacement'});assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 let legacyReads=0;Object.defineProperty(f.early,'reactions',{configurable:true,get(){legacyReads++;return[];}});
 const expected=legacyScope(f,roots,c.reply.result.textReport.facts.texts);assert.equal(legacyReads,1);
 if(mode==='own replacement'){
  const target=c.reply.result.textTargets.find(row=>row.nodeId===f.label.id);
  c.send('v3-audit-text-replace','advance-text',{runId:'capture',replacements:[{focusActionId:target.focusActionId,before:'Продолжить',after:'Далее'}]});
  assert.equal((await c.until(m=>m.requestId==='advance-text')).type,'v3-audit-operation-result');
 }
 // The proof identifies the analyzed snapshot, including after an own replacement.
 Object.defineProperty(f.early,'reactions',{get(){throw Error('Unrelated scene scan must not run');}});
 c.send('v3-audit-verify','protected-proof',{runId:'capture'});
 const reply=await c.until(m=>m.requestId==='protected-proof');assert.equal(reply.type,'v3-audit-operation-result',reply.code);
 assert.deepEqual(reply.reviewScope??null,expected);
});

for(const mode of ['group','nested screens','review annotation'])
test('ambiguous review scopes prepare the legacy proof during collection: '+mode,async t=>{
 const f=reviewScene(t);let roots=[f.root];
 if(mode==='group'){
  const group=f.add(f.page,'group-scope','GROUP',{width:800.4,height:600,absoluteTransform:at(1000,500)});f.page.children=f.page.children.filter(n=>n!==f.root);f.root.parent=group;group.children.push(f.root);roots=[group];
 }
 if(mode==='nested screens'){
  for(let i=0;i<2;i++){const child=f.add(f.root,'nested-'+i,'FRAME',{width:375,height:600,absoluteTransform:at(1000+i*375,500)});f.add(child,'nested-text-'+i,'TEXT',{characters:'Nested '+i,absoluteTransform:at(1000+i*375,500)});}
 }
 if(mode==='review annotation')f.instance.getSharedPluginData=()=> 'apollo-text-review';
 f.page.selection=roots;f.bounds();let scans=0;
 const marker=mode==='nested screens'?f.nodes.get('nested-text-0'):f.early;
 Object.defineProperty(marker,'reactions',{get(){scans++;return[];}});
 const c=await capture(t,f,undefined,{nativeScreenRead:true});assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 assert.equal(scans,1);scans=0;
 const expected=legacyScope(f,roots,c.reply.result.textReport.facts.texts);assert.equal(scans,1);scans=0;
 c.send('v3-audit-verify','legacy-proof',{runId:'capture'});
 const reply=await c.until(m=>m.requestId==='legacy-proof');assert.equal(reply.type,'v3-audit-operation-result',reply.code);
 assert.equal(scans,0);assert.deepEqual(reply.reviewScope??null,expected);
});

test('UX finalization returns the collected proof without another scene walk or component lookup',async t=>{
 const f=reviewScene(t),c=await capture(t,f,undefined,{nativeScreenRead:true});
 assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 const expected=legacyScope(f,[f.root],c.reply.result.textReport.facts.texts);assert(expected);
 let reads=0;
 f.root.findAll=()=>{reads++;throw Error('Unexpected final traversal');};
 f.instance.getMainComponentAsync=async()=>{reads++;throw Error('Unexpected final component lookup');};
 Object.defineProperty(f.label,'characters',{get(){reads++;throw Error('Unexpected final text read');}});
 c.send('v3-audit-verify','snapshot-only',{runId:'capture'});
 const reply=await c.until(m=>m.requestId==='snapshot-only');
 assert.equal(reply.type,'v3-audit-operation-result',reply.code);assert.deepEqual(reply.reviewScope,expected);assert.equal(reads,0);
});

test('per-screen discovery does not prepare a legacy proof before its original text collection',async t=>{
 const f=reviewScene(t);let reads=0;
 for(let i=0;i<2;i++){
  const child=f.add(f.root,'nested-'+i,'FRAME',{width:375,height:600,absoluteTransform:at(1000+i*375,500)});
  const text=f.add(child,'nested-value-'+i,'TEXT',{characters:'Nested '+i,absoluteTransform:at(1000+i*375,500)});
  if(!i)Object.defineProperty(text,'reactions',{get(){reads++;return[];}});
 }
 f.bounds();
 const c=await capture(t,f,undefined,{nativeScreenRead:true,perScreenCapture:true});
 assert.equal(c.reply.type,'v3-audit-result',c.reply.code);assert.equal(reads,0);
 c.send('v3-audit-read-texts','collect-screen',{runId:'capture',scopeIds:[f.root.id]});
 assert.equal((await c.until(m=>m.requestId==='collect-screen')).type,'v3-audit-operation-result');assert.equal(reads,1);
 reads=0;c.send('v3-audit-verify','finish-screen',{runId:'capture'});
 assert.equal((await c.until(m=>m.requestId==='finish-screen')).type,'v3-audit-operation-result');assert.equal(reads,0);
});

test('removing the final walk does not permit replacement of externally changed text',async t=>{
 const f=reviewScene(t),c=await capture(t,f,undefined,{nativeScreenRead:true,canMutate:true});
 assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 const target=c.reply.result.textTargets.find(row=>row.nodeId===f.label.id);
 f.label.characters='Изменено дизайнером';
 c.send('v3-audit-verify','finish-snapshot',{runId:'capture'});
 assert.equal((await c.until(m=>m.requestId==='finish-snapshot')).type,'v3-audit-operation-result');
 c.send('v3-audit-text-replace','stale-text',{runId:'capture',replacements:[{focusActionId:target.focusActionId,before:'Продолжить',after:'Далее'}]});
 const reply=await c.until(m=>m.requestId==='stale-text');
 assert.equal(reply.type,'v3-audit-operation-error');assert.equal(reply.mutationStarted,false);assert.equal(f.label.characters,'Изменено дизайнером');
});

for(const field of ['characters','absoluteTransform'])test('failed original '+field+' read survives in one UX diagnostic before any result',async t=>{
 const f=scene(t);f.nodes.get('scrim').name='Decoration';
 Object.defineProperty(f.label,field,{get(){throw Error('Node does not exist; private canvas contents must stay private');}});
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-error');assert.equal(c.reply.code,'AUDIT_FAILED');
 const failure=c.reply.failure;
 assert.equal(failure.operation,field==='characters'?'read-characters':'read-absolute-transform');
 assert.equal(failure.nodeId,f.label.id);assert.equal(failure.reason,'not-found-or-unpublished');
 assert.equal(failure.exceptionName,'Error');assert.equal(failure.context,'exception');
 const {createV3UiClient}=require('../src/v3-audit/ui-client');
 const client=createV3UiClient({send(){}});t.after(()=>client.close());
 client.start({requestId:'capture',kind:'texts',uiPreferences:{pickerLabel:'Desktop',pageTypeId:null,shellAuditEnabled:false}});client.accept(c.reply);
 assert.equal(client.getState().texts.result,null);
 const diagnostic=JSON.parse(JSON.stringify(client.textDiagnostic()));
 assert.deepEqual(diagnostic.lastAttempt.captureFailure,failure);
 assert.equal(diagnostic.trace.find(row=>row.side==='native').firstFailure.operation,failure.operation);
 assert.equal(diagnostic.trace.find(row=>row.side==='native').firstFailure.nodeId,f.label.id);
 assert(!JSON.stringify(diagnostic).includes('private canvas'));assert(!JSON.stringify(diagnostic).includes('Продолжить'));
});

test('an original computation failure labels its last native read without claiming a getter exception',async t=>{
 const f=scene(t);f.label.absoluteTransform=undefined;
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-error');
 assert.equal(c.reply.failure.nodeId,f.label.id);assert.equal(c.reply.failure.operation,'read-absolute-transform');
 assert.equal(c.reply.failure.exceptionName,'TypeError');assert.equal(c.reply.failure.context,'last-read');
});

test('inline protection detects notified text insertion inside an initially text-free branch',async t=>{
 const f=scene(t);f.nodes.get('scrim').name='Decoration';const branch=f.add(f.root,'empty-branch','FRAME',{name:'Decoration'});
 const c=await capture(t,f);assert.equal(c.reply.type,'v3-audit-result',c.reply.code);
 const added=f.add(branch,'new-text','TEXT',{characters:'New content',absoluteTransform:at(1030,560)});
 c.port.observeChange({nodeChanges:[{type:'CREATE',id:added.id,node:added}]});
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
 const changed=f.nodes.get(hiddenSelf?'hidden-text':'hidden-parent');changed.visible=true;
 c.port.observeChange({nodeChanges:[{type:'PROPERTY_CHANGE',id:changed.id,node:changed,properties:['visible']}]});
 c.send('v3-audit-verify','visible-boundary',{runId:'capture'});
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
