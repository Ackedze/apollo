'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),crypto=require('node:crypto');
const {buildSync}=require('esbuild'),{createV3UiClient}=require('../src/v3-audit/ui-client'),{buildV3Groups}=require('../src/v3-audit/ui-model');
const {BRIDGE}=require('../src/v3-audit/transport');
const code=buildSync({stdin:{contents:'Object.assign(exports,require("./src/v3-audit/liquid-glass-live"),require("./src/v3-audit/native-port"))',resolveDir:path.join(__dirname,'..')},bundle:true,write:false,platform:'node',format:'cjs',supported:{'object-rest-spread':false}}).outputFiles[0].text;
const mod={exports:{}};new Function('module','exports','require',code)(mod,mod.exports,require);
const catalog=require('./fixtures/glassur-catalog.json');
const family='d'.repeat(40),old='a'.repeat(40),target=catalog.targets[0].variants[0].key;
const registry={schemaVersion:'apollo.legacy-components.v1',platform:'iOS',scope:catalog.scope,migration:{schemaVersion:'apollo.liquid-glass-migration.v1',catalog},families:[{key:family,name:'Old',variantKeys:[old],source:'catalog'}]};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check){const deadline=Date.now()+4000;while(!check()){if(Date.now()>deadline)throw Error('Timed out');await delay(10);}}
test('Liquid Glass sync updates findings, counts and export through replace / Undo / Redo, isolating stale messages',()=>{
 const c=createV3UiClient({send(){}}),items=[{id:'one',name:'Old',focusActionId:'focus-one',liquidGlassStatus:'violation'},{id:'two',name:'Manual',liquidGlassStatus:'unknown'}];
 c.start({requestId:'review',uiPreferences:{pickerLabel:'iOS'}});c.accept({type:'v3-audit-result',schemaVersion:BRIDGE,requestId:'review',kind:'components',result:{runId:'review',dataId:'a'.repeat(64),visibleViews:{liquidGlass:items,relevance:{current:[]}},liquidGlass:{status:'connected'},report:{},textReport:{facts:{texts:[]}}}});
 const sync=(sequence,updates,runId='review')=>c.accept({type:'v3-audit-liquid-glass-sync',schemaVersion:BRIDGE,runId,sequence,updates});
 sync(1,[{id:'one',status:'current'}]);assert.deepEqual(c.getState().result.visibleViews.liquidGlass.map(x=>x.id),['two']);assert.equal(c.getState().stale,true);
 const restored={id:'one',status:'legacy',classification:'violation',reason:'variant-property-disabled',matchBasis:'variant-key',source:'catalog'};
 sync(2,[restored]);assert.deepEqual(c.getState().result.visibleViews.liquidGlass.map(x=>x.id),['one','two']);assert.equal(c.getState().result.visibleViews.liquidGlass[0].focusActionId,'focus-one');assert.equal(c.getState().result.report.liquidGlass.findings.length,2);
 assert.equal(buildV3Groups(c.getState().result,{pickerLabel:'iOS'}).groups.find(g=>g.id==='components').count,2);
 const before=c.getState().result;sync(1,[{id:'one',status:'current'}]);sync(3,[{id:'one',status:'current'}],'other-run');sync(3,[{id:'outside',status:'current'}]);sync(3,[{id:'one',status:'current'},{id:'one',status:'current'}]);assert.equal(c.getState().result,before);
 sync(3,[{id:'one',status:'current'}]);assert.equal(c.getState().result.report.liquidGlass.findings.length,1);
 sync(4,[{id:'one',status:'unknown'}]);assert.deepEqual(c.getState().result.liquidGlass.syncUnknownIds,['one']);assert(buildV3Groups(c.getState().result,{pickerLabel:'iOS'}).groups.find(g=>g.id==='components').categories.find(x=>x.id==='liquidGlass').entries.some(x=>x.classification==='unknown'));
 sync(5,[restored]);assert.deepEqual(c.getState().result.liquidGlass.syncUnknownIds,[]);c.close();
});
test('live Liquid Glass reads fresh handles and instance properties, preserving uncertainty and container ownership',async t=>{
 const resultKey=catalog.scope.resultScreen.familyKey,navKey=catalog.scope.resultScreen.navigationBarKeys[0],glass=catalog.scope.resultScreen.glassProperty;
 const r=structuredClone(registry);r.families.push({key:resultKey,source:'catalog',variantKeys:['b'.repeat(40)],variantCondition:{property:glass,equals:'False',missingPropertyValue:'False',valueSource:'instance-properties',variantValues:{['b'.repeat(40)]:'True'}}},{key:navKey,source:'catalog',variantKeys:['c'.repeat(40)]});
 const page={id:'page',type:'PAGE'},root={id:'root',type:'FRAME',parent:page},nodes=new Map();
 const instance=(id,key,set,parent=root,props={})=>{const n={id,type:'INSTANCE',name:id,visible:true,opacity:1,parent,variantProperties:props,getMainComponentAsync:async()=>({key,parent:{type:'COMPONENT_SET',key:set,name:id}})};nodes.set(id,n);return n;};
 const result=instance('result','b'.repeat(40),resultKey),nav=instance('nav','c'.repeat(40),navKey,result),normal=instance('toggle',old,family),bad=instance('bad',old,family);bad.getMainComponentAsync=async()=>{throw Error('unreadable');};
 globalThis.figma={getNodeByIdAsync:async id=>nodes.get(id)};t.after(()=>delete globalThis.figma);
 const read=()=>mod.exports.readTrackedLiquidGlass(['result','nav','toggle','bad'],['root'],'page',{registry:r,error:null},()=>{});
 let updates=await read();assert.equal(updates.find(x=>x.id==='result').status,'legacy');assert.equal(updates.find(x=>x.id==='nav').status,'current');assert.equal(updates.find(x=>x.id==='bad').status,'unknown');
 result.variantProperties={[glass]:'True'};updates=await read();assert.equal(updates[0].status,'current');assert.equal(updates[1].status,'legacy');
 const trueKey=catalog.targets.find(f=>f.key===resultKey).variants[0].key;
 r.families.find(f=>f.key===resultKey).variantCondition.variantValues[trueKey]='True';
 result.getMainComponentAsync=async()=>({key:trueKey,parent:{type:'COMPONENT_SET',key:resultKey,name:'Result'}});
 for(const [props,status] of [[undefined,'unknown'],[{[glass]:'invalid'},'unknown'],[{[glass]:'False'},'legacy'],[{[glass]:'True'},'current']]){result.variantProperties=props;assert.equal((await read())[0].status,status);}
 // Undo restores a new handle, not the one cached before replacement.
 const newer=instance('toggle',target,'9'.repeat(40));updates=await read();assert.equal(updates.find(x=>x.id==='toggle').status,'current');nodes.set('toggle',normal);assert.equal((await read()).find(x=>x.id==='toggle').status,'legacy');
 newer.visible=false;nodes.set('toggle',newer);assert.equal((await read()).find(x=>x.id==='toggle').status,'current');
 await assert.rejects(mod.exports.readTrackedLiquidGlass(['result'],['root'],'page',{registry:r,error:null},()=>{throw Error('cancelled');}),/cancelled/);
});
test('native review pins original roots and Proxy registry; document changes synchronize Undo/Redo after invalidation',async t=>{
 const index=structuredClone(require('./fixtures/v3-audit-compact-index.cjs').data);for(const row of Object.values(index.payload.components.rows))if(row.type==='component')row.platforms=['iOS'];index.dataId=crypto.createHash('sha256').update(JSON.stringify(index.payload)).digest('hex');
 const r=structuredClone(registry);for(const family of r.migration.catalog.targets)family.fileKey='SyntheticLibrary';r.sourceIndexDataId=index.dataId;r.registryId=crypto.createHash('sha256').update(JSON.stringify(r)).digest('hex');
 const page={id:'page',type:'PAGE',name:'Fixture',parent:null,explicitVariableModes:{},children:[],selection:[]},main={id:'main',type:'COMPONENT',name:'Old',key:old,remote:true,parent:{type:'COMPONENT_SET',key:family,name:'Old'},children:[]};let current=main;
 const node={id:'old',type:'INSTANCE',name:'Old',parent:page,visible:true,opacity:1,width:40,height:24,children:[],overrides:[],componentProperties:{},variantProperties:{},getMainComponentAsync:async()=>current};page.children=[node];page.selection=[node];
 globalThis.figma={currentPage:page,currentUser:null,fileKey:'file',root:{name:'Fixture'},editorType:'figma',mixed:Symbol(),variables:{getVariableCollectionByIdAsync:async()=>null},getNodeByIdAsync:async id=>id===node.id?node:null,importComponentByKeyAsync:async()=>main};t.after(()=>delete globalThis.figma);
 const messages=[];let port;
 port=mod.exports.createV3NativePort({useCompactIndex:true,post(message){messages.push(message);if(message.type==='v3-audit-data-request')queueMicrotask(()=>port.accept({type:'v3-audit-data-response',schemaVersion:message.schemaVersion,requestId:message.requestId,ownerRequestId:message.ownerRequestId,result:message.operation==='compact-index'?{source:'proxy',text:JSON.stringify(index)}:message.operation==='sha256'?crypto.createHash('sha256').update(message.text).digest('hex'):r}));},readRevision:()=>0,isUnavailable:()=>false,canMutate:()=>false,onBusy(){},onMutation(){},pluginVersion:'test'});t.after(()=>port.close());
 await assert.rejects(port.liquidGlassReview('missing','iOS'),/недоступен/);
 port.accept({type:'v3-audit-run',schemaVersion:BRIDGE,requestId:'accepted',kind:'components',channel:'iOS',pageType:null,shellAuditEnabled:true});await until(()=>messages.some(m=>['v3-audit-result','v3-audit-error'].includes(m.type)));
 assert(messages.some(m=>m.type==='v3-audit-result'),JSON.stringify(messages.at(-1)));
 page.selection=[];const handoff=await port.liquidGlassReview('accepted','iOS');assert.deepEqual(handoff.roots,[node]);assert.equal(handoff.registry.registryId,r.registryId);assert.deepEqual(handoff.candidates,[{id:node.id,key:old}]);
 const updates=()=>messages.filter(m=>m.type==='v3-audit-liquid-glass-sync');current=Object.assign({},main,{key:target,parent:{type:'COMPONENT_SET',key:catalog.targets[0].key,name:'LG'}});port.invalidate();port.recordLiquidGlassReplacements([node.id]);await until(()=>updates().length===1);assert.equal(updates()[0].updates[0].status,'current');
 current=main;port.observeChange({nodeChanges:[{id:node.id,type:'PROPERTY_CHANGE',properties:['mainComponent']}]});await until(()=>updates().length===2);assert.equal(updates()[1].updates[0].status,'legacy');
 current=Object.assign({},main,{key:target,parent:{type:'COMPONENT_SET',key:catalog.targets[0].key,name:'LG'}});port.observeChange({nodeChanges:[{id:node.id,type:'PROPERTY_CHANGE',properties:['mainComponent']}]});await until(()=>updates().length===3);assert.equal(updates()[2].updates[0].status,'current');
 let release;node.getMainComponentAsync=()=>new Promise(resolve=>{release=()=>resolve(current);});
 port.observeChange({nodeChanges:[{id:node.id,type:'PROPERTY_CHANGE',properties:['mainComponent']}]});await until(()=>release);
 current=main;node.getMainComponentAsync=async()=>current;port.observeChange({nodeChanges:[{id:node.id,type:'PROPERTY_CHANGE',properties:['mainComponent']}]});release();
 await until(()=>updates().length===4);assert.equal(updates()[3].updates[0].status,'legacy');await delay(120);assert.equal(updates().length,4);
 await assert.rejects(port.liquidGlassReview('accepted','Android'),/недоступен/);figma.fileKey='other';await assert.rejects(port.liquidGlassReview('accepted','iOS'),/другой макет/);
});

test('V3 audit exposes footer patterns without a component entry and syncs their native Dark replacement and Undo',async t=>{
 const f=require('./glassur/footer-fixture.cjs').footerFixture(),index=structuredClone(require('./fixtures/v3-audit-compact-index.cjs').data),r=structuredClone(f.registry);
 r.schemaVersion='apollo.legacy-components.v1';r.sourceIndexDataId=index.dataId;for(const family of r.migration.catalog.targets)family.fileKey='SyntheticLibrary';r.registryId=crypto.createHash('sha256').update(JSON.stringify(r)).digest('hex');
 globalThis.figma=Object.assign({},f.api,{root:{name:'Fixture'},editorType:'figma',currentUser:null});t.after(()=>delete globalThis.figma);
 const messages=[];let port;port=mod.exports.createV3NativePort({useCompactIndex:true,post(m){messages.push(m);if(m.type==='v3-audit-data-request')queueMicrotask(()=>port.accept({type:'v3-audit-data-response',schemaVersion:m.schemaVersion,requestId:m.requestId,ownerRequestId:m.ownerRequestId,result:m.operation==='compact-index'?{source:'proxy',text:JSON.stringify(index)}:m.operation==='sha256'?crypto.createHash('sha256').update(m.text).digest('hex'):r}));},readRevision:()=>0,isUnavailable:()=>false,canMutate:()=>false,onBusy(){},onMutation(){},pluginVersion:'test'});t.after(()=>port.close());
 port.accept({type:'v3-audit-run',schemaVersion:BRIDGE,requestId:'footer-review',kind:'components',channel:'iOS',pageType:null,shellAuditEnabled:true});await until(()=>messages.some(m=>['v3-audit-result','v3-audit-error'].includes(m.type)));
 const result=messages.find(m=>m.type==='v3-audit-result');assert(result,JSON.stringify(messages.at(-1)));const finding=result.result.visibleViews.liquidGlass.find(n=>n.id==='footer');assert(finding);assert.equal(finding.componentKey,null);assert.equal(finding.liquidGlassPatternId,'apollo.liquid-glass.blur-footer');
 const {createGlassyMigration}=require('../src/skills/glassur/migration');const engine=createGlassyMigration(f.api,f.catalog,()=>assert.fail('No library component import'));const source=f.catalog.patterns[0].source,audit=await engine.audit(f.root,source);await engine.execute(f.root,source,audit,audit.targetKey);
 port.invalidate();port.recordLiquidGlassReplacements(['footer']);const updates=()=>messages.filter(m=>m.type==='v3-audit-liquid-glass-sync');await until(()=>updates().length===1);assert.equal(updates()[0].updates.find(n=>n.id==='footer').status,'current');
 f.root.effects=[];port.observeChange({nodeChanges:[{id:'footer',type:'PROPERTY_CHANGE',properties:['effects']}]});await until(()=>updates().length===2);assert.equal(updates()[1].updates.find(n=>n.id==='footer').status,'legacy');
});
