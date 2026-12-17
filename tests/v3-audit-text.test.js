const test=require('node:test'),assert=require('node:assert/strict');
const {createV3UiClient}=require('../src/v3-audit/ui-client'),p=require('../src/v3-audit/transport');
const {buildV3Groups}=require('../src/v3-audit/ui-model');
const {VERSION:nativeReadVersion,HEADER:nativeReadHeader}=require('../src/skills/shared/editorial-native-read');
const testPng='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=';
const settings={pickerLabel:'Desktop',pageTypeId:null,shellAuditEnabled:false};
const source={path:'rules.md',ruleId:'гайды/автоисправления'};
const operations=['nbsp-after-short-word'];
const groupKey=JSON.stringify(['uxw.group.v1','ab',[[source.path,source.ruleId]],operations]);
const tick=()=>new Promise(setImmediate),ok=value=>({ok:true,json:async()=>value});
test('role response details survive a failed ordinary run in the one downloadable diagnostic with no model text',async()=>{
 const attempt={attempt:1,scopeNodeIds:['card'],inputTexts:1,contextTexts:0,imageCount:0,status:'failed',
  received:{roles:{state:'invalid'},platforms:{state:'missing'},imageRequests:{state:'array',count:0,rows:[]},positionRoles:{state:'array',count:0,rows:[]},resources:{state:'array',count:0,rows:[]}},
  rejected:[{field:'roles',reason:'FIELD_NOT_ARRAY',input:'secret-text'}],prompt:'secret-text',png:'secret-text'};
 const diag={schemaVersion:'apollo.editorial-run-diagnostics.v1',skillId:'ux-writer-v2',phase:'role_assignment',status:'failed',roleAttempts:[attempt],roleAttemptsDropped:0};
 const f=setup({request:async()=>ok({run:{id:'role-failed',status:'failed',error:{code:'UX_WRITER_RESPONSE_INVALID'},editorialDiagnostics:diag}})});
 try{
  f.start('role-detail');f.reply('role-detail',captured('role-detail'));await tick();
  assert.equal(f.client.getState().texts.result,null);
  const one=f.client.textDiagnostic(),a=one.lastAttempt.editorialDiagnostics.roleAttempts[0];
  assert.equal(a.received.roles.state,'invalid');assert.equal(a.received.platforms.state,'missing');assert.deepEqual(a.received.imageRequests,{state:'array',count:0,rows:[]});
  assert.deepEqual(a.rejected,[{field:'roles',reason:'FIELD_NOT_ARRAY'}]);assert(!JSON.stringify(one).includes('secret-text'));
  assert.deepEqual(f.client.snapshot('texts').lastAttempt.editorialDiagnostics.roleAttempts,[a]);
 }finally{f.client.close();}
});
function captured(id){return{runId:id,dataId:'a'.repeat(64),textTargets:[{nodeId:'text',focusActionId:'v3-focus-0'}],textReport:{reportId:id+':texts',reportKind:'apollo-text-audit-report',summary:{scannedTextNodes:1},facts:{texts:[{node:{id:'text',visible:true},text:'Тест',ancestors:[]}]}}};}
function setup(options={}){const sent=[],client=createV3UiClient(Object.assign({send:message=>sent.push(message),pollDelay:0},options));return{client,sent,start:(id,kind='texts')=>client.start({requestId:id,kind,uiPreferences:settings}),reply:(id,result,kind='texts')=>client.accept({type:'v3-audit-result',schemaVersion:p.BRIDGE,requestId:id,kind,result})};}

test('text/PNG timing summary survives trace eviction by focus and replacement in both downloads',async()=>{
 const base={id:'timing-remote',nativeReadVersion},scope={nodeId:'card',name:'Screen',width:800},tickets=[{id:'read-text',kind:'ux-screen-texts',screenIds:['card']},{id:'read-image',kind:'ux-screen-images',screenIds:['card']}];
 const complete=captured('timing');complete.mutationAvailable=true;complete.textReport.facts.scopes=[{...scope,overlay:false}];
 complete.frameTextScopes=[{scopeNodeId:'card',collected:2,included:1,excludedNodeIds:['outside'],uncertainGeometry:[]}];
 const validation={skillId:'ux-writer-v2',findings:[{nodeId:'text',priority:'warning',category:'Типографика',message:'Правка',replacement:'Новый текст',sources:[source]}],coverageGaps:[]};let posts=0;
 const f=setup({readNativeReadVersion:()=>nativeReadVersion,readNativeReadKinds:()=>['ux-screen-texts','ux-screen-images'],request:async(url,init)=>{
  if(url.endsWith('/runs'))return ok({run:{...base,status:'running',nativeRead:tickets[0]}});
  posts++;return ok({run:posts===1?{...base,status:'running',nativeRead:tickets[1]}:{...base,status:'completed',validation}});
 }});
 const detail={scopeNodeId:'card',nativeOperationMs:0,preparationMs:0,timings:{originalCollectionMs:20,componentContextMs:5,operations:{'read-main-component':{count:2,totalMs:5,maxMs:4,nodeId:'text'},secret:{count:1,totalMs:1,maxMs:1}}},secret:'must-not-copy'};
 const reply=(request,extra={})=>f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:request.requestId,runId:'timing',...extra});
 try{
  f.start('timing');f.reply('timing',{runId:'timing',dataId:null,deferredScopes:[scope],textTargets:[],textReport:{reportId:'initial',scan:{durationMs:1},facts:{texts:[],scopes:[]}}});await tick();
  reply(f.sent.find(m=>m.type==='v3-audit-read-texts'),{textReadDiagnostic:detail,capture:complete,textCapture:{scopeNodeId:'card',status:'available',report:{...complete.textReport,scan:{durationMs:37}}}});await tick();
  reply(f.sent.find(m=>m.type==='v3-audit-read-screens'),{textScreens:[{scopeNodeId:'card',image:testPng}]});await tick();
  reply(f.sent.find(m=>m.type==='v3-audit-verify'));await tick();
  const before=f.client.textDiagnostic().nativeReadSummary;
  assert.equal(before.runId,'timing');assert.equal(before.discoveryDurationMs,1);assert.equal(before.reads.length,2);
  assert.deepEqual(before.frameTextScopes,complete.frameTextScopes);
  assert.deepEqual(before.reads.map(r=>[r.kind,r.scopeNodeId,r.outcome]),[['ux-screen-texts','card','completed'],['ux-screen-images','card','completed']]);
  assert.equal(before.reads[0].details.timings.originalCollectionMs,20);assert.equal(before.reads[0].details.timings.componentContextMs,5);assert.equal(before.reads[0].details.timings.operations['read-main-component'].nodeId,'text');assert(!JSON.stringify(before).includes('secret'));assert(before.reads[0].submitDurationMs>=0);assert(before.reads[0].nativeRoundTripOverheadMs>=0);
  assert.equal(before.reads[0].collectionDurationMs,37);assert(before.reads.every(r=>Number.isFinite(r.durationMs)&&r.durationMs>=0));
  const focusing=f.client.focus('timing','v3-focus-0');reply(f.sent.find(m=>m.type==='v3-audit-focus'));assert.equal(await focusing,true);
  const applying=f.client.replaceTexts(['text']);reply(f.sent.find(m=>m.type==='v3-audit-text-replace'),{stale:false,mutationStarted:true,textReplacements:[{nodeId:'text',text:'Новый текст'}]});assert.equal(await applying,true);
  const full=f.client.snapshot('texts');assert.equal(full.trace.droppedSessions,2);
  assert.deepEqual(full.nativeReadSummary,before);assert.deepEqual(f.client.textDiagnostic().nativeReadSummary,before);
  assert(!JSON.stringify(before).includes(testPng));assert(!JSON.stringify(before).includes('Тест'));
  f.start('timing-next');assert.deepEqual(f.client.textDiagnostic().nativeReadSummary.reads,[]);assert.equal(f.client.textDiagnostic().nativeReadSummary.runId,'timing-next');
 }finally{f.client.close();}
});
test('final binding rejection survives a main response failure in compact and full downloads',async()=>{
 const binding={scopeNodeIds:['card'],inputNodeCount:1,responseState:'array',receivedFindingCount:1,inScopeFindingCount:0,rejectedCount:1,rejected:[{findingNumber:1,nodeId:'I12:37;37:53',reason:'not-in-current-screen-input',text:'private-value'}]};
 const diag={schemaVersion:'apollo.editorial-run-diagnostics.v1',skillId:'ux-writer-v2',phase:'validation',status:'failed',finalNodeBindings:[binding]};
 const f=setup({request:async()=>ok({run:{id:'binding-failed',status:'failed',error:{code:'UX_WRITER_RESPONSE_INVALID'},editorialDiagnostics:diag}})});
 try{
  const capture=captured('binding-local');capture.textReport.facts.scopes=[{nodeId:'card',name:'Screen',width:800}];
  f.start('binding-local');f.reply('binding-local',capture);await tick();assert.equal(f.client.getState().texts.result,null);
  const compact=f.client.textDiagnostic(),full=f.client.snapshot('texts'),one=compact.lastAttempt.editorialDiagnostics.finalNodeBindings[0];
  assert.deepEqual(one.rejected,[{findingNumber:1,reason:'not-in-current-screen-input',nodeId:'I12:37;37:53'}]);assert.deepEqual(full.lastAttempt.editorialDiagnostics.finalNodeBindings,[one]);assert(!JSON.stringify(compact).includes('private-value'));
 }finally{f.client.close();}
});

test('per-screen UI exchanges owned single captures and exposes final actions only after all screens and native verification',async()=>{
 const scopes=[{nodeId:'one',name:'Первый',width:800},{nodeId:'two',name:'Второй',width:390}],events=[];
 const base={id:'per-screen-remote',nativeReadVersion},ticket=index=>({id:'read_'+index,kind:'ux-screen-texts',screenIds:[scopes[index].nodeId]});
 const facts=scopes.map(s=>({node:{id:'text-'+s.nodeId,name:'Label',visible:true},text:'Для кого',scopeNodeId:s.nodeId,effectiveOpacity:1,ancestors:[]}));
 const validation={skillId:'ux-writer-v2',findings:facts.map(t=>({nodeId:t.node.id,priority:'warning',category:'Типографика',message:'Правка',replacement:'Для\u00a0кого',sources:[source]})),coverageGaps:[]};
 let index=0;
 const f=setup({readNativeReadVersion:()=>nativeReadVersion,readNativeReadKinds:()=>['ux-screen-texts','ux-screen-images'],request:async(url,init)=>{
  if(url.endsWith('/runs')){const body=JSON.parse(init.body);assert.deepEqual(body.report.facts.pendingScopes,scopes);assert.deepEqual(body.report.facts.texts,[]);assert.equal(init.headers[nativeReadHeader],nativeReadVersion);return ok({run:{...base,status:'running',nativeRead:ticket(0)}});}
  assert.equal(init.method,'POST');const body=JSON.parse(init.body);assert.equal(body.kind,'ux-screen-texts');assert.equal(body.results.length,1);
  assert.deepEqual(body.results[0].report.facts.texts,[facts[index]]);events.push('model:'+scopes[index].nodeId);index++;
  return ok({run:index===2?{...base,status:'completed',validation}:{...base,status:'running',nativeRead:ticket(1)}});
 }});
 try{
  f.start('per-screen');assert.equal(f.sent[0].perScreenCapture,true);
  f.reply('per-screen',{runId:'per-screen',dataId:null,deferredScopes:scopes,textTargets:[],textReport:{reportId:'discovery',scan:{channel:'Desktop'},facts:{texts:[],scopes:[]}}});
  for(let i=0;i<2;i++){
   await tick();const read=f.sent.filter(m=>m.type==='v3-audit-read-texts')[i];assert(read);assert.deepEqual(read.scopeIds,[scopes[i].nodeId]);events.push('capture:'+scopes[i].nodeId);
   assert.equal(f.client.getState().texts.result,null);assert.equal(await f.client.focus('per-screen','v3-focus-0'),false);
   const capture={runId:'per-screen',dataId:'a'.repeat(64),textTargets:i===1?facts.map((t,k)=>({nodeId:t.node.id,focusActionId:'v3-focus-'+k})):[],
    textReport:{reportId:'aggregate',scan:{channel:'Desktop'},facts:{texts:facts.slice(0,i+1),scopes:scopes.slice(0,i+1).map(s=>({...s,overlay:false}))}}};
   f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:read.requestId,runId:'per-screen',capture,
    textCapture:{scopeNodeId:scopes[i].nodeId,status:'available',report:{reportKind:'apollo-ux-writer-report',reportId:scopes[i].nodeId,scan:{channel:'Desktop'},facts:{texts:[facts[i]],scopes:[{...scopes[i],overlay:false}]}}}});
  }
  await tick();assert.equal(f.client.getState().texts.result,null);const verify=f.sent.find(m=>m.type==='v3-audit-verify');assert(verify);
  f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:verify.requestId,runId:'per-screen'});await tick();
  assert.deepEqual(events,['capture:one','model:one','capture:two','model:two']);assert.equal(f.client.getState().texts.result.findings.length,2);assert.equal(f.client.getState().texts.capture.textTargets.length,2);assert.equal(f.client.busy(),false);
 }finally{f.client.close();}
});

test('Stop during a per-screen native read cancels its owned ticket and ignores the late capture',async()=>{
 const ticket={id:'read-held',kind:'ux-screen-texts',screenIds:['one']},receipts=[];
 const f=setup({readNativeReadVersion:()=>nativeReadVersion,readNativeReadKinds:()=>['ux-screen-texts'],request:async(url,init)=>{
  if(url.endsWith('/runs'))return ok({run:{id:'held-remote',status:'running',nativeReadVersion,nativeRead:ticket}});
  receipts.push(JSON.parse(init.body));return ok({run:{id:'held-remote',status:'cancelled'}});
 }});
 try{
  f.start('held');f.reply('held',{runId:'held',dataId:null,deferredScopes:[{nodeId:'one',name:'Первый',width:800}],textTargets:[],textReport:{reportId:'discovery',facts:{texts:[],scopes:[]}}});await tick();
  const read=f.sent.find(m=>m.type==='v3-audit-read-texts');assert(read);assert(f.client.stop());await tick();
  assert.deepEqual(receipts,[{id:ticket.id,kind:ticket.kind,status:'cancelled'}]);
  const summary=f.client.textDiagnostic().nativeReadSummary;assert.equal(summary.reads.length,1);assert.equal(summary.reads[0].outcome,'cancelled');
  f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:read.requestId,runId:'held',capture:captured('held'),textCapture:{scopeNodeId:'one',status:'available',report:{}}});await tick();
  assert.equal(f.client.getState().texts.result,null);assert.equal(f.client.busy(),false);assert(!f.sent.some(m=>m.type==='v3-audit-verify'));
  assert.deepEqual(f.client.textDiagnostic().nativeReadSummary,summary);
 }finally{f.client.close();}
});
for(const scopeName of ['', ' \t '])test('native text capture allows unnamed scope '+JSON.stringify(scopeName)+' and keeps verification and navigation',async t=>{
 const path=require('node:path'),crypto=require('node:crypto'),esbuild=require('esbuild');
 const built=esbuild.buildSync({entryPoints:[path.join(__dirname,'../src/v3-audit/native-port.ts')],bundle:true,write:false,platform:'node',format:'cjs',supported:{'object-rest-spread':false}});
 const mod={exports:{}};new Function('require','module','exports',built.outputFiles[0].text)(require,mod,mod.exports);
 const page={id:'page',type:'PAGE',name:'Example'},root={id:'card',type:'FRAME',name:scopeName,width:320,height:500,visible:true,parent:page,
  absoluteBoundingBox:{x:0,y:0,width:320,height:500},async exportAsync(){return Buffer.from(testPng.split(',')[1],'base64');}};
 const text={id:'text',type:'TEXT',name:'Title',visible:true,opacity:1,characters:'Check this',parent:root,absoluteTransform:[[1,0,0],[0,1,0]]};
 root.absoluteTransform=[[1,0,0],[0,1,0]];root.findAll=fn=>root.children.filter(fn);
 root.children=[text];page.children=[root];page.selection=[root];
 let focused;
 globalThis.figma={currentPage:page,root:{name:'Fixture'},fileKey:'fixture',editorType:'figma',mixed:Symbol('mixed'),base64Encode:bytes=>Buffer.from(bytes).toString('base64'),
  getNodeByIdAsync:async id=>[page,root,text].find(node=>node.id===id),viewport:{scrollAndZoomIntoView(nodes){focused=nodes[0];}}};
 t.after(()=>delete globalThis.figma);
 const protocol=require('../src/v3-audit/protocol'),fileId='a'.repeat(64),url='https://ackedze.github.io/design-system_ab/policy.json';
 const body={schemaVersion:protocol.SCHEMA,entryUrl:url,policyFileId:fileId,files:[{id:fileId,sha256:'b'.repeat(64),bytes:10,urls:[url]}]};
 const manifest=Object.assign({dataId:crypto.createHash('sha256').update(protocol.canonical(body)).digest('hex')},body);
 const messages=[];let port;
 port=mod.exports.createV3NativePort({pluginVersion:'0.4.17',readRevision:()=>0,isUnavailable:()=>false,canMutate:()=>false,
  onBusy(){},onMutation(){},post(message){
   messages.push(message);
   if(message.type==='v3-audit-data-request')queueMicrotask(()=>port.accept(Object.assign({type:'v3-audit-data-response',schemaVersion:p.VERSION,
    requestId:message.requestId,ownerRequestId:message.ownerRequestId},message.operation==='manifest'?{result:manifest}:{error:'AUDIT_DATA_UNAVAILABLE'})));
  }});
 t.after(()=>port.close());
 async function until(predicate){
  const deadline=Date.now()+4000;
  while(!messages.some(predicate)){assert(Date.now()<deadline,'native operation did not finish');await new Promise(setImmediate);}
  return messages.find(predicate);
 }
 const send=(type,requestId,extra)=>port.accept(Object.assign({type,schemaVersion:p.BRIDGE,requestId},extra));
 send('v3-audit-run','capture',{kind:'texts',channel:'Desktop',pageType:null,shellAuditEnabled:false,nativeScreenRead:true});
 const captured=await until(message=>message.type==='v3-audit-result'||message.type==='v3-audit-error');
 assert.equal(captured.type,'v3-audit-result',captured.code);
 assert.equal(captured.result.dataId,manifest.dataId);
 assert.equal(captured.result.textReport.facts.scopes[0].width,320);
 assert.equal(captured.result.textReport.facts.scopes[0].name,scopeName);
 assert.equal(captured.result.textReport.facts.scopes[0].nodeId,root.id);
 assert.equal(captured.result.textReport.facts.texts[0].node.id,text.id);
 assert(!messages.some(message=>message.type==='v3-audit-data-request'&&message.operation==='asset'));
 assert.equal(captured.result.textReport.facts.overlayScreens,undefined);
 send('v3-audit-read-screens','read-screen',{runId:'capture',scopeIds:['card']});
 assert.deepEqual((await until(message=>message.requestId==='read-screen')).textScreens,[{scopeNodeId:'card',image:testPng}]);
 send('v3-audit-read-screens','foreign-screen',{runId:'capture',scopeIds:['none']});
 assert.equal((await until(message=>message.requestId==='foreign-screen')).code,'AUDIT_SCOPE_UNAVAILABLE');
 root.fills=[{type:'SOLID',color:{r:1,g:0,b:0}}];
 send('v3-audit-read-screens','changed-screen',{runId:'capture',scopeIds:['card']});
 assert.deepEqual((await until(message=>message.requestId==='changed-screen')).textScreens,[{scopeNodeId:'card',image:testPng}]);
 delete root.fills;
 send('v3-audit-verify','verify',{runId:'capture'});
 const verified=await until(message=>message.requestId==='verify');
 assert.equal(verified.type,'v3-audit-operation-result',verified.code);
 send('v3-audit-focus','focus',{runId:'capture',focusActionId:captured.result.textTargets[0].focusActionId});
 const focus=await until(message=>message.requestId==='focus');
 assert.equal(focus.type,'v3-audit-operation-result',focus.code);
 assert.equal(focused,text);
 text.characters='Changed during the model run';
 port.observeChange({nodeChanges:[{type:'PROPERTY_CHANGE',id:text.id,node:text,properties:['characters']}]});
 send('v3-audit-verify','changed',{runId:'capture'});
 const changed=await until(message=>message.requestId==='changed');
 assert.equal(changed.code,'AUDIT_SOURCE_CHANGED');
});
test('native text capture preserves path segments and checks sibling uniqueness outside the selection', async () => {
 const path=require('node:path'),esbuild=require('esbuild');
 const built=esbuild.buildSync({
  stdin:{contents:"export {collectApolloTextFacts} from './stats/textReport'; export {buildNodePath} from './utils/nodeHelpers';",
    resolveDir:path.join(__dirname,'../src/v3-audit'),loader:'ts'},
  bundle:true,write:false,platform:'node',format:'cjs',supported:{'object-rest-spread':false},
 });
 const mod={exports:{}};new Function('require','module','exports',built.outputFiles[0].text)(require,mod,mod.exports);
 const {collectApolloTextFacts,buildNodePath}=mod.exports;
 const page={id:'page',type:'PAGE',name:'Example',children:[]};
 const component={id:'cta',type:'COMPONENT',name:'CTA',parent:page,key:'a'.repeat(40),children:[]};
 function child(parent,id,name,type='FRAME') {
  const node={id,name,type,parent,children:[],visible:true,width:100,characters:'Text'};
  parent.children.push(node);
  return node;
 }
 const segmented=child(child(child(component,'content','Content'),'inner','Inner'),'label','Label','TEXT');
 const flatName=child(child(component,'joined','Content / Inner'),'other','Label','TEXT');
 const hidden=child(flatName.parent,'hidden','Label','TEXT');hidden.visible=false;
 const facts=await collectApolloTextFacts([segmented,flatName],buildNodePath,async()=>null,undefined,undefined,[]);
 assert.equal(facts[0].node.path,facts[1].node.path);
 assert.deepEqual(facts[0].componentPath.map(part=>[part.name,part.uniqueName]),[
  ['CTA',true],['Content',true],['Inner',true],['Label',true],
 ]);
 assert.deepEqual(facts[1].componentPath.map(part=>[part.name,part.uniqueName]),[
  ['CTA',true],['Content / Inner',true],['Label',false],
 ]);
 assert.equal(facts[0].componentPath[0].nodeId,facts[0].ancestors[0].nodeId);
});
test('verification catches a sibling name collision introduced during a native lookup', async () => {
 const path=require('node:path'),esbuild=require('esbuild');
 const built=esbuild.buildSync({
  stdin:{contents:"export {createV3SourceObservation} from './source-observation'; export {collectApolloTextFacts} from './stats/textReport'; export {buildNodePath} from './utils/nodeHelpers';",
    resolveDir:path.join(__dirname,'../src/v3-audit'),loader:'ts'},
  bundle:true,write:false,platform:'node',format:'cjs',supported:{'object-rest-spread':false},
 });
 const mod={exports:{}};new Function('require','module','exports',built.outputFiles[0].text)(require,mod,mod.exports);
 const {createV3SourceObservation,collectApolloTextFacts,buildNodePath}=mod.exports;
 const page={id:'page',type:'PAGE',name:'Example'};
 const main={id:'main',type:'COMPONENT',name:'TopBar',key:'a'.repeat(40),remote:true,parent:page};
 const instance={id:'topbar',type:'INSTANCE',name:'TopBar',componentProperties:{},parent:page,getMainComponentAsync:async()=>main};
 const counter={id:'counter',type:'FRAME',name:'Counter',parent:instance};
 const text={id:'selected',type:'TEXT',name:'N',parent:counter,width:10,characters:'N'};
 const sibling={id:'outside-selection',type:'TEXT',name:'Template',parent:counter,characters:'X'};
 instance.children=[counter];counter.children=[text,sibling];page.children=[instance,main];
 const proof=createV3SourceObservation('texts'),guard=()=>{};
 await proof.prepare([text],guard,false);
 const [fact]=await collectApolloTextFacts([text],buildNodePath,async()=>null,guard,proof.snapshot,[]);
 assert.equal(fact.componentPath.at(-1).uniqueName,true);
 await proof.verify(guard);

 let resume;
 const started=new Promise(resolve=>{
  instance.getMainComponentAsync=()=>new Promise(resolveMain=>{resume=()=>resolveMain(main);resolve();});
 });
 const result=proof.verify(guard);
 await started;
 sibling.name='N';
 resume();
 await assert.rejects(result,/AUDIT_SOURCE_CHANGED/);
 assert.deepEqual(proof.diagnostic(),{reason:'observed-facts-changed',nodeId:'counter',fields:['childNames']});
});
test('text check submits the original V3 report only, verifies native freshness, and keeps Ask independent',async()=>{
 const calls=[],validation={findings:[{id:'finding',nodeId:'text',title:'Текст',priority:'warning'}],responseMarkdown:'Проверено'};
 const f=setup({request:async(url,options)=>{calls.push({url,options});return ok({success:true,run:{id:'remote-1',status:'completed',validation}});}});
 try{f.start('text-run');const result=captured('text-run');f.reply('text-run',result);await tick();assert.equal(f.client.getState().busy,true);assert.equal(f.client.getState().texts.result,null);
  assert.equal(calls.length,1);assert.match(calls[0].url,/\/v1\/analyze\/codex\/runs$/);assert.deepEqual(JSON.parse(calls[0].options.body),{report:result.textReport});
  const verify=f.sent.find(message=>message.type==='v3-audit-verify');assert(verify);f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:verify.requestId,runId:'text-run'});await tick();
  assert.equal(f.client.getState().texts.result,validation);assert.equal(f.client.getState().busy,false);assert(!f.sent.some(message=>/resolve-contract|document-audit/.test(message.type)));
 }finally{f.client.close();}
});
test('Stop after POST discards late model result and starts a new capture without dropping saved result',async()=>{
 let release;const f=setup({request:()=>new Promise(resolve=>{release=resolve;})});
 try{f.start('old');f.reply('old',captured('old'));await tick();assert(f.client.stop());assert.equal(f.client.busy(),false);assert.match(f.client.getState().notice,/на сервере может продолжаться/);
  f.start('next');release(ok({success:true,run:{id:'old-remote',status:'completed',validation:{findings:[],responseMarkdown:'old'}}}));await tick();assert.equal(f.client.getState().texts.result,null);assert.equal(f.client.getState().busy,true);assert(!f.sent.some(message=>message.type==='v3-audit-verify'));
 }finally{f.client.close();}
});
test('model reply from changed native source is never accepted',async()=>{
 const f=setup({request:async()=>ok({success:true,run:{id:'remote',status:'completed',validation:{findings:[],responseMarkdown:'Нет замечаний'}}})});
 try{f.start('stale');f.reply('stale',captured('stale'));await tick();const verify=f.sent.find(message=>message.type==='v3-audit-verify');assert(verify);
  f.client.accept({type:'v3-audit-operation-error',schemaVersion:p.BRIDGE,requestId:verify.requestId,runId:'stale',code:'AUDIT_SOURCE_CHANGED'});await tick();assert.equal(f.client.getState().texts.result,null);assert.match(f.client.getState().error,/Макет изменился/);
 }finally{f.client.close();}
});
test('out-of-scope text findings and mismatched operation identity are refused',async()=>{
 const f=setup({request:async()=>ok({success:true,run:{id:'remote',status:'completed',validation:{findings:[{nodeId:'foreign'}],responseMarkdown:'x'}}})});
 try{f.start('scope');f.reply('scope',captured('scope'));await tick();assert.equal(f.client.getState().texts.result,null);assert.equal(f.client.getState().busy,false);assert(!f.sent.some(message=>message.type==='v3-audit-verify'));}finally{f.client.close();}
});
test('package RPC is closed to known opaque asset paths and canceled replies never cross native bridge',async()=>{
 const calls=[];let release;const f=setup({request:async(url)=>{calls.push(url);return new Promise(resolve=>{release=resolve;});}});
 try{f.client.accept({type:'v3-audit-data-request',schemaVersion:p.VERSION,requestId:'data',ownerRequestId:'run',operation:'asset',dataId:'a'.repeat(64),fileId:'b'.repeat(64),url:'https://foreign'});await tick();assert.equal(calls.length,0);
  const message={type:'v3-audit-data-request',schemaVersion:p.VERSION,requestId:'data',ownerRequestId:'run',operation:'asset',dataId:'a'.repeat(64),fileId:'b'.repeat(64)};f.client.accept(message);await tick();assert.equal(calls[0],'http://localhost:3001/v1/audit-data/'+message.dataId+'/assets/'+message.fileId);
  f.client.accept({type:'v3-audit-data-cancel',schemaVersion:p.VERSION,requestId:'data',ownerRequestId:'run'});release(ok({text:'late'}));await tick();assert(!f.sent.some(message=>message.type==='v3-audit-data-response'));
 }finally{f.client.close();}
});
test('V3 categories retain zero-diff unknown coverage and keep raw baseline out of issue counts',()=>{
 const item={id:'node',name:'Example',comparisonIssues:['Недостаточно данных'],relevance:'unknown',diffs:[]};
 const result={visibleViews:{relevance:{unknown:[item]},changesWip:[{id:'raw',diffs:[{nodeId:'child',message:'baseline'}]}]}};
 const summary=buildV3Groups(result,settings),components=summary.groups.find(group=>group.id==='components');
 assert.equal(summary.total,0);assert.equal(summary.incomplete,true);assert.equal(components.categories.some(category=>['unknown','changesWip'].includes(category.id)),false);assert.equal(summary.unconfirmed.entries.length,1);assert.equal(summary.unconfirmed.entries[0].item,item);assert.equal(result.visibleViews.relevance.unknown[0],item);assert.equal(require('../src/v3-audit/ui-model').nativeMetrics(result,settings).checks.find(check=>check.id==='v3:unknown').status,'incomplete');assert.equal(summary.groups.find(group=>group.id==='icons').connected,true);
});
test('fresh UI capture never supplies arbitrary roots and a stale previous component result stays visible',async()=>{
 const f=setup();try{f.start('one','components');const first=Object.assign(captured('one'),{visibleViews:{relevance:{current:[]}}});f.reply('one',first,'components');assert.equal(f.client.getState().result,first);
  f.client.invalidate();assert.equal(f.client.getState().stale,true);f.start('two','components');assert.equal(f.client.getState().result,first);f.client.accept({type:'v3-audit-error',schemaVersion:p.BRIDGE,requestId:'two',code:'AUDIT_DATA_PACKAGE_MISSING'});assert.equal(f.client.getState().result,first);assert.equal(f.client.getState().stale,true);
  for(const message of f.sent.filter(message=>message.type==='v3-audit-run')){assert.equal('rootIds'in message,false);assert(p.command(message));}
 }finally{f.client.close();}
});
test('source invalidation cancels a pending native text verification and discards its late reply',async()=>{
 const f=setup({request:async()=>ok({success:true,run:{id:'remote',status:'completed',validation:{findings:[],responseMarkdown:'done'}}})});
 try{f.start('verifying');f.reply('verifying',captured('verifying'));await tick();const verify=f.sent.find(message=>message.type==='v3-audit-verify');assert(verify);
  f.client.accept({type:'v3-audit-invalidated',schemaVersion:p.BRIDGE,runId:'verifying'});await tick();assert.equal(f.client.busy(),false);assert(f.sent.some(message=>message.type==='v3-audit-cancel'&&message.requestId===verify.requestId));
  f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:verify.requestId,runId:'verifying'});await tick();assert.equal(f.client.getState().texts.result,null);assert.match(f.client.getState().error,/Макет изменился/);
 }finally{f.client.close();}
});
test('structured comparisons use original V3 display names and never stringify opaque objects',()=>{
 const {comparisons}=require('../src/v3-audit/ui-model');assert.deepEqual(comparisons({details:{property:'fill',reference:{value:{}},actual:{value:{}}}}),[]);
 assert.deepEqual(comparisons({details:{property:'variant.SingleIcon',reference:{value:false},actual:{value:true}}}),[{property:'SingleIcon',before:'False',after:'True'}]);
 assert.deepEqual(comparisons({details:{property:'text.style',reference:{displayName:'Action/16–20'},actual:{binding:{name:'Action/11–16'}}}}),[{property:'Типографика',before:'Action/16–20',after:'Action/11–16'}]);
});
test('new text capture shows the loading state and preserves the accepted result for a failed retry',async t=>{
 const path=require('node:path'),esbuild=require('esbuild'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
 const built=esbuild.buildSync({entryPoints:[path.join(__dirname,'../src/v3-audit/TextAudit.tsx')],bundle:true,write:false,platform:'node',format:'cjs',loader:{'.css':'empty','.module.css':'empty'},external:['react','react-dom','react-dom/*']});const module={exports:{}};new Function('require','module','exports',built.outputFiles[0].text)(require,module,module.exports);
 globalThis.document={visibilityState:'visible'};t.after(()=>delete globalThis.document);
 const validation={findings:[{id:'old-finding',nodeId:'text',title:'Сохранённое замечание',priority:'warning'}],responseMarkdown:'Сохранённый текст'};
 const f=setup({request:async()=>ok({success:true,run:{id:'remote',status:'completed',validation}})});
 try{
  f.start('accepted');f.reply('accepted',captured('accepted'));await tick();const verify=f.sent.find(m=>m.type==='v3-audit-verify');f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:verify.requestId,runId:'accepted'});await tick();
  f.start('next');let markup=renderToStaticMarkup(React.createElement(module.exports.TextAudit,{state:f.client.getState(),client:f.client,onStart:()=>{},onStop:()=>{},onClose:()=>{},startDisabled:false}));
  assert.doesNotMatch(markup,/Сохранённое замечание/);assert.match(markup,/Подключаем данные проверки/);assert.equal(f.client.getState().texts.result,validation);
  f.client.accept({type:'v3-audit-error',schemaVersion:p.BRIDGE,requestId:'next',code:'AUDIT_DATA_PACKAGE_MISSING'});
  markup=renderToStaticMarkup(React.createElement(module.exports.TextAudit,{state:f.client.getState(),client:f.client,onStart:()=>{},onStop:()=>{},onClose:()=>{},startDisabled:false}));assert.match(markup,/Сохранённое замечание/);assert.match(markup,/Повтори проверку текстов перед применением/);assert.equal(f.client.getState().texts.result,validation);
 }finally{f.client.close();}
});
test('JSON snapshot separates accepted payload and pending/failed diagnostics without legacy audit fallback',async()=>{
 const f=setup(),input=Object.assign({},settings);try{
  let snapshot=f.client.snapshot('components');assert.equal(snapshot.engine,'apollo-v3');assert.equal(snapshot.status,'diagnostic');assert.equal(snapshot.hasAcceptedResult,false);assert.equal(snapshot.originalPayload,null);
  f.client.start({requestId:'pending',kind:'components',uiPreferences:input});input.pickerLabel='iOS';snapshot=f.client.snapshot('components');assert.equal(snapshot.pending.requestId,'pending');assert.equal(snapshot.settings.pickerLabel,'Desktop');assert.equal(snapshot.status,'diagnostic');
  const payload=Object.assign(captured('pending'),{visibleViews:{relevance:{current:[]}},baseChecks:[]});f.reply('pending',payload,'components');snapshot=f.client.snapshot('components');assert.equal(snapshot.hasAcceptedResult,true);assert.equal(snapshot.status,'accepted');assert.deepEqual(snapshot.originalPayload,payload);snapshot.originalPayload.dataId='mutated-export';assert.equal(f.client.getState().result.dataId,'a'.repeat(64));
  f.start('failed','components');f.client.accept({type:'v3-audit-error',schemaVersion:p.BRIDGE,requestId:'failed',code:'AUDIT_DATA_PACKAGE_MISSING'});snapshot=f.client.snapshot('components');assert.equal(snapshot.runId,'pending');assert.equal(snapshot.lastAttempt.requestId,'failed');assert.equal(snapshot.lastAttempt.error,'AUDIT_DATA_PACKAGE_MISSING');assert.equal(snapshot.stale,true);assert.equal(snapshot.status,'stale');assert.match(snapshot.error,/Обнови данные Proxy/);
  assert.throws(()=>f.client.snapshot('legacy'),/AUDIT_REQUEST_INVALID/);
 }finally{f.client.close();}
});
test('download uses current V3 JSON in a local blob and revokes its temporary URL',async()=>{
 const f=setup();let blob,clicks=0,revoked=0,link;
 const oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL,oldDocument=globalThis.document;
 URL.createObjectURL=value=>{blob=value;return'blob:owned-synthetic';};URL.revokeObjectURL=value=>{assert.equal(value,'blob:owned-synthetic');revoked++;};globalThis.document={createElement:tag=>{assert.equal(tag,'a');link={click(){clicks++;}};return link;}};
 try{const snapshot=f.client.download('texts');assert.equal(clicks,1);assert.match(link.download,/^apollo-v3-texts-diagnostic\.json$/);assert.deepEqual(JSON.parse(await blob.text()),snapshot);assert.equal(snapshot.status,'diagnostic');assert.equal(snapshot.hasAcceptedResult,false);await new Promise(resolve=>setTimeout(resolve,5));assert.equal(revoked,1);}
 finally{URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;if(oldDocument===undefined)delete globalThis.document;else globalThis.document=oldDocument;f.client.close();}
});
test('one UX diagnostic download retains a failed first capture and resets its cause for the next run',async()=>{
 const f=setup();let blob,download;
 const oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL,oldDocument=globalThis.document;
 URL.createObjectURL=value=>{blob=value;return'blob:capture-diagnostic';};URL.revokeObjectURL=()=>{};
 globalThis.document={createElement:()=>({set download(value){download=value;},click(){}})};
 const failure={callsite:'text-collection',operation:'read-characters',nodeId:'1:2',reason:'not-found-or-unpublished',exceptionName:'Error',context:'exception',raw:'private-canvas-value',stack:'private-path'};
 try{
  f.start('failed-first');f.client.accept({type:'v3-audit-error',schemaVersion:p.BRIDGE,requestId:'failed-first',code:'AUDIT_FAILED',failure});
  assert.equal(f.client.getState().texts.result,null);f.client.downloadTextDiagnostic();
  const text=await blob.text(),result=JSON.parse(text);assert.equal(download,'ux-writer-diagnostics.json');
  assert.equal(result.lastAttempt.captureFailure.nodeId,'1:2');assert.equal(result.lastAttempt.captureFailure.operation,'read-characters');
  assert(!text.includes('private'));assert.equal(f.client.snapshot('texts').lastAttempt.captureFailure.nodeId,'1:2');
  f.start('second');f.client.accept({type:'v3-audit-error',schemaVersion:p.BRIDGE,requestId:'second',code:'AUDIT_DATA_UNAVAILABLE'});
  assert.equal(f.client.textDiagnostic().lastAttempt.captureFailure,undefined);
 }finally{URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;if(oldDocument===undefined)delete globalThis.document;else globalThis.document=oldDocument;f.client.close();}
});

test('UX-writer sends native scope and component identity, then focuses the exact text in its accepted run',async()=>{
  const calls=[];
  const finding={nodeId:'text',priority:'warning',category:'Типографика',message:'Пробел после предлога',replacement:'В кабинете',sources:[{path:'references/guide.md',ruleId:'Переносы'}]};
  const validation={skillId:'ux-writer-v2',coverageGaps:[],findings:[finding]};
  const f=setup({request:async(url,options)=>{calls.push({url,options});return ok({success:true,run:{id:'ux-remote',status:'completed',validation}});}});
  try{
    const result=captured('ux-run');
    result.textReport.scan={channel:'Desktop'};
    result.textReport.facts.scopes=[{nodeId:'card',name:'Карточка',width:320,overlay:false}];
    const fact=result.textReport.facts.texts[0];
    Object.assign(fact,{scopeNodeId:'card',effectiveOpacity:1,ancestors:[{nodeId:'button',name:'Переименованный инстанс',componentKey:'key',componentName:'[D] Button'}]});
    f.start('ux-run');f.reply('ux-run',result);await tick();
    const sent=JSON.parse(calls[0].options.body).report;
    assert.equal(sent.reportKind,'apollo-ux-writer-report');
    assert.deepEqual(sent.facts,result.textReport.facts);
    const verify=f.sent.find(message=>message.type==='v3-audit-verify');assert(verify);
    f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:verify.requestId,runId:'ux-run'});await tick();
    assert.equal(f.client.getState().texts.result,validation);
    const action=f.client.focus('ux-run','v3-focus-0');
    const focus=f.sent.find(message=>message.type==='v3-audit-focus');
    assert.equal(focus.focusActionId,'v3-focus-0');assert.equal(focus.runId,'ux-run');
    f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:focus.requestId,runId:'ux-run'});
    await action;
  }finally{f.client.close();}
});

test('native text collector uses a component-set name and key rather than the renamed instance label',async()=>{
  const path=require('node:path'),esbuild=require('esbuild');
  const built=esbuild.buildSync({entryPoints:[path.join(__dirname,'../src/v3-audit/stats/textReport.ts')],bundle:true,write:false,platform:'node',format:'cjs'});
  const mod={exports:{}};new Function('require','module','exports',built.outputFiles[0].text)(require,mod,mod.exports);
  const page={type:'PAGE',name:'Page'};
  const set={type:'COMPONENT_SET',name:'[D] Button'};
  const variant={type:'COMPONENT',name:'View=Primary',key:'component-key',parent:set};
  let mainReads=0;
  const card={id:'card',type:'FRAME',width:320,name:'Card',children:[],parent:page,opacity:0.5};
  const button={id:'button',type:'INSTANCE',name:'Button I renamed',parent:card,children:[],componentProperties:{},
    async getMainComponentAsync(){mainReads++;return variant;}};
  card.children.push(button);
  button.children.push(...['1:1','1:2'].map(id=>({id,type:'TEXT',name:'Label',characters:'В банк',parent:button})));
  const scopes=[];
  const facts=await mod.exports.collectApolloTextFacts([card],n=>n.name,async()=>null,()=>{},undefined,scopes);
  assert.equal(mainReads,1);
  assert.deepEqual(scopes,[{nodeId:'card',name:'Card',width:320,overlay:false}]);
  assert.deepEqual(facts.map(f=>[f.node.id,f.scopeNodeId,f.effectiveOpacity]),[['1:1','card',0.5],['1:2','card',0.5]]);
  assert.deepEqual(facts[0].owner,{nodeId:'button',name:'Button I renamed',componentName:'[D] Button',componentKey:'component-key',variantProperties:{}});
});
async function acceptedEditableText(extra={},setupCapture=()=>{}){
 const validation={skillId:'ux-writer-v2',coverageGaps:[],findings:[{nodeId:'text',priority:'warning',category:'Типографика',message:'Пробел',replacement:'Для\u00a0кого',sources:[]}]};
 Object.assign(validation,extra);
 let modelCalls=0;const f=setup({request:async()=>{modelCalls++;return ok({success:true,run:{id:'remote',status:'completed',validation}});}});
 const capture=captured('editable');capture.mutationAvailable=true;capture.textReport.facts.scopes=[];capture.textReport.facts.texts[0].text='Для кого';
 setupCapture(capture);f.start('editable');f.reply('editable',capture);await tick();
 const verify=f.sent.find(m=>m.type==='v3-audit-verify');if(verify)f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:verify.requestId,runId:'editable'});await tick();
 return Object.assign(f,{capture,validation,modelCalls:()=>modelCalls});
}
test('one common run gates edits until completion and verification, then a model failure offers retry without old cards',async t=>{
 const path=require('node:path'),esbuild=require('esbuild'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
 const built=esbuild.buildSync({entryPoints:[path.join(__dirname,'../src/v3-audit/TextAudit.tsx')],bundle:true,write:false,platform:'node',format:'cjs',loader:{'.css':'empty','.module.css':'empty'},external:['react','react-dom','react-dom/*']});
 const mod={exports:{}};new Function('require','module','exports',built.outputFiles[0].text)(require,mod,mod.exports);
 globalThis.document={visibilityState:'visible'};t.after(()=>delete globalThis.document);
 const validation={skillId:'ux-writer-v2',coverageGaps:[],findings:[{nodeId:'text',priority:'warning',category:'Типографика',message:'Готовая механическая правка',replacement:'Для\u00a0кого',sources:[]}]};
 let resolvePoll,posts=0,mode='pending',failureCode='OPENROUTER_UNAVAILABLE';
 const f=setup({request:async(url,options)=>{
  if(options?.method==='POST'){
   posts++;
   return ok({success:true,run:{id:'remote-'+posts,status:mode==='failure'?'failed':mode==='pending'?'running':'completed',
    error:mode==='failure'?{code:failureCode}:null,validation}});
  }
  return new Promise(resolve=>{resolvePoll=resolve;});
 }});
 const render=()=>renderToStaticMarkup(React.createElement(mod.exports.TextAudit,{state:f.client.getState(),client:f.client,onStart:()=>{},onStop:()=>{},onClose:()=>{},startDisabled:false}));
 const start=id=>{const capture=captured(id);capture.mutationAvailable=true;capture.textReport.facts.scopes=[];capture.textReport.facts.texts[0].text='Для кого';f.start(id);f.reply(id,capture);};
 const verify=async id=>{const request=f.sent.find(m=>m.type==='v3-audit-verify'&&m.runId===id);assert(request);f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:request.requestId,runId:id});await tick();};
 try{
  start('first');await tick();await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(f.client.getState().texts.result,null);assert.doesNotMatch(render(),/Готовая механическая правка|Применить всё/);
  assert.equal(await f.client.replaceTexts(['text']),false);assert.equal(f.client.editText('text','Преждевременно'),false);
  resolvePoll(ok({success:true,run:{id:'remote-1',status:'completed',validation}}));await tick();
  assert.equal(f.client.getState().busy,true);assert.equal(await f.client.replaceTexts(['text']),false);
  await verify('first');assert.match(render(),/Готовая механическая правка/);assert(f.client.editText('text','Для\u00a0кого'));
  assert.equal(posts,1);assert(!f.sent.some(m=>m.type==='v3-audit-text-replace'),'proposals must not mutate Figma automatically');
  mode='failure';start('failure');await tick();
  assert.match(f.client.getState().error,/Модель не справилась/);assert.match(render(),/Повторить анализ/);
  assert.doesNotMatch(render(),/Готовая механическая правка|Применить всё|Новая проверка/);
  assert.equal(await f.client.replaceTexts(['text']),false);assert.equal(f.client.editText('text','После сбоя'),false);
  assert.equal(f.client.snapshot('texts').lastAttempt.error,'OPENROUTER_UNAVAILABLE');assert.equal(f.client.snapshot('texts').lastAttempt.modelFailed,true);
  failureCode='OPENROUTER_CREDITS_REQUIRED';start('credits');await tick();
  assert.equal(f.client.getState().error,'OpenRouter отклонил запрос: недостаточно средств или исчерпан лимит API-ключа. Проверь в OpenRouter баланс и лимит ключа, подключённого в Apollo Proxy, затем повтори анализ.');
  assert.doesNotMatch(render(),/Модель не справилась|OPENROUTER_CREDITS_REQUIRED|Готовая механическая правка|Применить всё/);
  assert.match(render(),/role="alert"/);assert.match(render(),/Повторить анализ/);
  assert.equal(f.client.snapshot('texts').lastAttempt.error,'OPENROUTER_CREDITS_REQUIRED');assert.equal(f.client.snapshot('texts').lastAttempt.modelFailed,true);
  assert.equal(await f.client.replaceTexts(['text']),false);assert.equal(posts,3,'billing failure must not retry automatically');
  mode='success';start('retry');await tick();assert.equal(await f.client.replaceTexts(['text']),false);await verify('retry');
  assert.equal(posts,4);assert.equal(f.client.getState().texts.stale,false);assert.match(render(),/Готовая механическая правка/);assert.doesNotMatch(render(),/Повторить анализ|Модель не справилась/);
 }finally{f.client.close();}
});
test('text edits are retained as drafts and apply through the original native target without a paid recheck',async()=>{
 const f=await acceptedEditableText();try{
  assert(f.client.editText('text','Для\u202fкого – 👩🏽‍💻'));
  const applying=f.client.replaceTexts(['text']),request=f.sent.find(m=>m.type==='v3-audit-text-replace');assert(request);assert(p.command(request));
  assert.equal(request.runId,'editable');assert.deepEqual(request.replacements,[{focusActionId:'v3-focus-0',before:'Для кого',after:'Для\u202fкого – 👩🏽‍💻'}]);
  assert.equal(f.client.editText('text','late edit'),false);assert.equal(await f.client.replaceTexts(['text']),false);
  f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:request.requestId,runId:'editable',stale:true,mutationStarted:true,textReplacements:[{nodeId:'text',text:request.replacements[0].after}],message:'Заменён текст'});
  assert.equal(await applying,true);assert.deepEqual(f.client.getState().texts.applied,{text:request.replacements[0].after});assert.equal(f.client.getState().texts.stale,true);assert.equal(f.client.getState().texts.result,f.validation);assert.equal(f.capture.textReport.facts.texts[0].text,'Для кого');assert.equal(f.modelCalls(),1);assert.equal(f.sent.filter(m=>m.type==='v3-audit-run').length,1);
  assert.equal(await f.client.replaceTexts(['text']),false);
 }finally{f.client.close();}
});
test('unsafe edited values and unretained layers never reach the native replacement bridge',async()=>{
 const f=await acceptedEditableText();try{
  assert.equal(f.client.editText('invented','text'),false);f.client.editText('text','bad\u0000');assert.equal(await f.client.replaceTexts(['text']),false);
  f.client.editText('text','Для кого');assert.equal(await f.client.replaceTexts(['text']),false);
  assert.equal(await f.client.replaceTexts(['invented']),false);assert(!f.sent.some(m=>m.type==='v3-audit-text-replace'));
 }finally{f.client.close();}
});
test('native partial text failure makes only the text result stale and keeps the completed count',async()=>{
 const f=await acceptedEditableText();try{
  const applying=f.client.replaceTexts(['text']),request=f.sent.find(m=>m.type==='v3-audit-text-replace');
  f.client.accept({type:'v3-audit-operation-error',schemaVersion:p.BRIDGE,requestId:request.requestId,runId:'editable',code:'AUDIT_ACTION_FAILED',stale:true,mutationStarted:true,textReplacements:[{nodeId:'text',text:'Для\u00a0кого'}]});
  assert.equal(await applying,false);assert.deepEqual(f.client.getState().texts.applied,{text:'Для\u00a0кого'});assert.equal(f.client.getState().texts.stale,true);assert.equal(f.client.getState().stale,false);assert.match(f.client.getState().operation.message,/Заменено текстовых слоёв: 1/);assert.equal(f.modelCalls(),1);
 }finally{f.client.close();}
});

test('source refusal before a text write disables the accepted result until a new review',async()=>{
 const f=await acceptedEditableText();try{
  const applying=f.client.replaceTexts(['text']),request=f.sent.find(m=>m.type==='v3-audit-text-replace');
  f.client.accept({type:'v3-audit-operation-error',schemaVersion:p.BRIDGE,requestId:request.requestId,runId:'editable',code:'AUDIT_ACTION_SOURCE_CHANGED',mutationStarted:false});
  assert.equal(await applying,false);assert.equal(f.client.getState().texts.stale,true);assert.equal(await f.client.replaceTexts(['text']),false);assert.equal(f.modelCalls(),1);
 }finally{f.client.close();}
});

test('unverified layer metadata is optional, bound to captured targets and normalized',async()=>{
 const f=await acceptedEditableText({unverifiedTexts:[{nodeId:'text',reason:' Заглушка '},{nodeId:'text',reason:'Заглушка'},{nodeId:'text',reason:'Перекрытие'}]});
 try{assert.deepEqual(f.client.getState().texts.result.unverifiedTexts,[{nodeId:'text',reason:'Заглушка\nПерекрытие'}]);}finally{f.client.close();}
});
test('unverified layer metadata rejects foreign IDs and malformed or empty reasons',async()=>{
 for(const unverifiedTexts of [null,{},[{nodeId:'foreign',reason:'Пропуск'}],[{nodeId:'text',reason:' '}],[{nodeId:'text',reason:2}]]){
  const f=await acceptedEditableText({unverifiedTexts});try{assert.equal(f.client.getState().texts.result,null);assert.match(f.client.getState().error,/привязать/);}finally{f.client.close();}
 }
});
test('applied confirmation ignores native rows without an exact requested target and text',async()=>{
 const f=await acceptedEditableText();try{
  assert.equal(await f.client.replaceTexts(),false);
  assert.equal(await f.client.replaceTexts(['text','text']),false);
  assert.equal(await f.client.replaceTextGroup('editable','errors',groupKey),false);
  const applying=f.client.replaceTexts(['text']),request=f.sent.find(m=>m.type==='v3-audit-text-replace');
  f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:request.requestId,runId:'editable',stale:true,textReplacements:[{nodeId:'foreign',text:'Для\u00a0кого'},{nodeId:'text',text:'different'}]});
  assert.equal(await applying,true);assert.deepEqual(f.client.getState().texts.applied,{});
 }finally{f.client.close();}
});

test('batch sends only exact eligible changes, and partial refusal retains failed, contextual and manually edited cards',async()=>{
 const ids=['text','second','contextual','manual','previous'];
 const f=await acceptedEditableText({findings:ids.map((nodeId,index)=>({nodeId,priority:'warning',
  replacement:'Для\u00a0кого '+index,sources:[source],groupKey,operationIds:operations,bulkApplicable:nodeId!=='contextual'}))},capture=>{
  capture.textReport.facts.texts[0].text='Для кого 0';
  for(const [index,nodeId] of ids.entries()){
   if(index===0)continue;
   capture.textTargets.push({nodeId,focusActionId:'v3-focus-'+index});
   capture.textReport.facts.texts.push({node:{id:nodeId},text:'Для кого '+index});
  }
 });try{
  const individual=f.client.replaceTexts(['previous']),previous=f.sent.find(m=>m.type==='v3-audit-text-replace');
  f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:previous.requestId,runId:'editable',textReplacements:[{nodeId:'previous',text:previous.replacements[0].after}]});
  assert.equal(await individual,true);
  assert.equal(f.client.editText('manual','Ручная версия'),true);
  assert.equal(await f.client.replaceTextGroup('stale-run','errors',groupKey),false);
  assert.equal(await f.client.replaceTextGroup('editable','unchecked',groupKey),false);
  const applying=f.client.replaceTextGroup('editable','errors',groupKey);
  const request=f.sent.filter(m=>m.type==='v3-audit-text-replace').at(-1);
  assert.deepEqual(request.replacements,[
   {focusActionId:'v3-focus-0',before:'Для кого 0',after:'Для\u00a0кого 0'},
   {focusActionId:'v3-focus-1',before:'Для кого 1',after:'Для\u00a0кого 1'},
  ]);
  assert.equal(await f.client.replaceTextGroup('editable','errors',groupKey),false);
  f.client.accept({type:'v3-audit-operation-error',schemaVersion:p.BRIDGE,requestId:request.requestId,runId:'editable',code:'AUDIT_ACTION_FAILED',stale:true,mutationStarted:true,failedTextNodeId:'second',textReplacements:[{nodeId:'text',text:'Для\u00a0кого 0'}]});
  assert.equal(await applying,false);assert.deepEqual(f.client.getState().texts.applied,{previous:'Для\u00a0кого 4',text:'Для\u00a0кого 0'});
  assert.match(f.client.getState().operation.message,/Заменено текстовых слоёв: 1\./);
  assert.equal(f.client.getState().texts.stale,true);assert.equal(f.modelCalls(),1);
  assert.equal(await f.client.replaceTextGroup('editable','errors',groupKey),false);
  const groups=require('../src/v3-audit/text-review-model').textReviewGroups(f.client.getState().texts.result,f.client.getState().texts.applied);
  assert.deepEqual(groups.errors.map(row=>row.nodeId),['second','contextual','manual']);
 }finally{f.client.close();}
});

test('failed focus keeps the existing stale refusal for the text run',async()=>{
 const f=await acceptedEditableText();try{
  const focusing=f.client.focus('editable','v3-focus-0'),request=f.sent.find(m=>m.type==='v3-audit-focus');
  f.client.accept({type:'v3-audit-operation-error',schemaVersion:p.BRIDGE,requestId:request.requestId,runId:'editable',code:'AUDIT_ACTION_FAILED',stale:true});
  assert.equal(await focusing,false);assert.equal(f.client.getState().texts.stale,true);
 }finally{f.client.close();}
});

test('confirmed sequential replacements remove only completed rows and keep remaining drafts and targets',async()=>{
 const f=await acceptedEditableText({findings:['text','second'].map(nodeId=>({nodeId,priority:'warning',replacement:'Для\u00a0кого',sources:[]}))},capture=>{
  capture.textTargets.push({nodeId:'second',focusActionId:'v3-focus-1'});capture.textReport.facts.texts.push({node:{id:'second'},text:'Для кого'});
 });try{
  const {textReviewGroups,textReplacements}=require('../src/v3-audit/text-review-model');f.client.editText('second','Для\u202fкого');
  for(const [index,nodeId]of ['text','second'].entries()){
   const applying=f.client.replaceTexts([nodeId]),request=f.sent.filter(m=>m.type==='v3-audit-text-replace').at(-1);assert.equal(request.replacements.length,1);
   f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:request.requestId,runId:'editable',stale:false,textReplacements:[{nodeId,text:request.replacements[0].after}]});assert(await applying);
   const state=f.client.getState().texts;assert.equal(state.stale,false);assert.equal(textReviewGroups(state.result,state.applied).errors.length,1-index);assert.equal(textReplacements(state).length,1-index);
  }
  assert.equal(f.client.getState().texts.result,f.validation);assert.equal(f.capture.textReport.facts.texts[0].text,'Для кого');assert.equal(f.modelCalls(),1);
 }finally{f.client.close();}
});

test('ordinary UX Writer exports safe diagnostics from the current or last attempt',async()=>{
 const endpoint='http://localhost:3001/v1/analyze/codex/runs';
 const protectedText='Текст макета из предыдущей проверки';
 const untrusted='synthetic-private-argument';
 const legacy={id:'legacy-run',status:'completed',validation:{skillId:'ux-writer-v2',coverageGaps:[],findings:[]}};
 const editorialDiagnostics={schemaVersion:'apollo.editorial-run-diagnostics.v1',skillId:'ux-writer-v2',
  phase:'validation',status:'failed',steps:[{phase:'validation',status:'failed',raw:untrusted}],
  failure:{code:'UX_WRITER_RESPONSE_INVALID',reason:'FINAL_FINDING_FIELD_INVALID',rowNumber:2,field:'replacement',response:untrusted},
  apiKey:untrusted,rawResponse:untrusted};
 const editorialCheck={attempts:2,completed:1,inputTexts:0};
 const f=setup({request:async(url,options)=>{
  assert.equal(url,endpoint);
  if(JSON.parse(options.body).report.reportId==='previous:texts')return ok({run:legacy});
  return ok({run:{id:'failed-run',status:'failed',error:{code:'UX_WRITER_RESPONSE_INVALID'},
   editorialDiagnostics,editorialCheck:{...editorialCheck,raw:untrusted}}});
 }});
 function source(id){
  const result=captured(id);
  result.textReport.facts.scopes=[{nodeId:'card',name:'Макет',width:400,overlay:false}];
  result.textReport.facts.texts[0].text=protectedText;
  return result;
 }
 try{
  f.start('previous');f.reply('previous',source('previous'));await tick();
  const verify=f.sent.find(message=>message.type==='v3-audit-verify');
  f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:verify.requestId,runId:'previous'});
  await tick();
  const previous=f.client.snapshot('texts').originalPayload;
  assert(previous);
  assert.equal(f.client.textDiagnostic().lastAttempt.editorialDiagnostics,undefined);
  f.start('failed');
  assert.equal(f.client.textDiagnostic().lastAttempt.requestId,'failed');
  assert.equal(f.client.textDiagnostic().lastAttempt.status,'running');
  f.reply('failed',source('failed'));await tick();
  const diagnostic=f.client.textDiagnostic();
  assert.equal(diagnostic.lastAttempt.requestId,'failed');
  assert.equal(diagnostic.lastAttempt.status,'failed');
  assert.deepEqual(diagnostic.lastAttempt.editorialDiagnostics.failure,{
   code:'UX_WRITER_RESPONSE_INVALID',reason:'FINAL_FINDING_FIELD_INVALID',rowNumber:2,field:'replacement'
  });
  assert.deepEqual(diagnostic.lastAttempt.editorialDiagnostics.steps,[{phase:'validation',status:'failed'}]);
  assert.deepEqual(diagnostic.lastAttempt.editorialCheck,editorialCheck);
  const exportJSON=JSON.stringify(diagnostic);
  assert(!exportJSON.includes(protectedText));
  assert(!exportJSON.includes(untrusted));
  assert(!exportJSON.includes('originalPayload'));
  assert.deepEqual(f.client.snapshot('texts').originalPayload,previous);
  f.start('cancelled');f.client.stop();
  f.client.accept({type:'v3-audit-cancelled',schemaVersion:p.BRIDGE,requestId:'cancelled'});
  assert.equal(f.client.textDiagnostic().lastAttempt.requestId,'cancelled');
  assert.equal(f.client.textDiagnostic().lastAttempt.status,'cancelled');
  assert.equal(f.client.textDiagnostic().lastAttempt.editorialCheck,undefined);
 }finally{f.client.close();}
});

test('the normal text run sends a scoped PNG only to Proxy and preserves coverage notes in the result',async()=>{
 const coverageNotes=['Тексты под оверлеем на экране «Карточка» не проверялись.'];
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=';
 const overlayScreens=[{scopeNodeId:'card',image}];
 let sentFacts;
 const f=setup({request:async(url,options)=>{
  assert.equal(url,'http://localhost:3001/v1/analyze/codex/runs');
  sentFacts=JSON.parse(options.body).report.facts;
  return ok({run:{id:'remote-overlay',status:'completed',validation:{skillId:'ux-writer-v2',findings:[],coverageGaps:[],
   coverageNotes,excludedTextCount:1,unverifiedTexts:[]}}});
 }});
 try{
  const incoming=captured('overlay');
  incoming.textReport.facts.scopes=[{nodeId:'card',name:'Карточка',width:400,overlay:true}];
  incoming.textReport.facts.overlayScreens=overlayScreens;
  Object.assign(incoming.textReport.facts.texts[0],{scopeNodeId:'card',x:-4,y:64});
  f.start('overlay');f.reply('overlay',incoming);await tick();
  assert.deepEqual(sentFacts.overlayScreens,overlayScreens);
  assert.deepEqual([sentFacts.texts[0].x,sentFacts.texts[0].y],[-4,64]);
  const verify=f.sent.find(message=>message.type==='v3-audit-verify');
  assert.ok(!JSON.stringify(f.client.snapshot('texts')).includes(image));
  f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:verify.requestId,runId:'overlay'});await tick();
  const saved=f.client.snapshot('texts');
  assert.deepEqual(saved.originalPayload.validation.coverageNotes,coverageNotes);
  assert.equal(saved.originalPayload.validation.excludedTextCount,1);
  assert.ok(!JSON.stringify(saved).includes(image));
  assert.ok(!JSON.stringify(f.client.textDiagnostic()).includes(image));
  assert.equal(f.client.textDiagnostic().lastAttempt.status,'completed');
 }finally{f.client.close();}
});

test('on-demand PNG unavailability survives in the same compact file after a completed partial run',async()=>{
 const nativeRead={id:'read_png',kind:'ux-screen-images',screenIds:['card']},base={id:'remote-png',nativeReadVersion};
 const validation={skillId:'ux-writer-v2',findings:[],coverageGaps:['Image unavailable'],unverifiedTexts:[{nodeId:'text',reason:'Image unavailable'}]};
 const replies=[],f=setup({readNativeReadVersion:()=>nativeReadVersion,request:async(url,init)=>{
  if(url.endsWith('/runs'))return ok({run:{...base,status:'running',nativeRead}});
  replies.push(JSON.parse(init.body));return ok({run:{...base,status:'completed',validation}});
 }});
 try{
  const input=captured('image-run');input.textReport.facts.scopes=[{nodeId:'card',width:400,overlay:false}];
  f.start('image-run');f.reply('image-run',input);await tick();
  const read=f.sent.find(row=>row.type==='v3-audit-read-screens');assert(read);
  const event={sequence:1,elapsedMs:15,event:'screen-image-unavailable',scopeNodeId:'card',nodeId:'card',operation:'image-export',reason:'export-timeout',raw:'private-image-data'};
  const trace={schemaVersion:'apollo.v3-audit-trace.v1',side:'native',kind:'texts',requestId:read.requestId,runId:'image-run',dropped:0,firstFailure:null,events:[event]};
  f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:read.requestId,runId:'image-run',textScreens:[],trace});await tick();
  assert.equal(replies[0].results[0].status,'unavailable');
  const verify=f.sent.find(row=>row.type==='v3-audit-verify');assert(verify);
  f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:verify.requestId,runId:'image-run'});await tick();
  const file=JSON.parse(JSON.stringify(f.client.textDiagnostic()));assert.equal(file.lastAttempt.status,'completed');
  assert.equal(file.nativeReadSummary.reads[0].outcome,'unavailable');assert.equal(file.nativeReadSummary.reads[0].scopeNodeId,'card');
  assert.deepEqual(file.lastAttempt.imageDiagnostics,[{scopeNodeId:'card',operation:'image-export',reason:'export-timeout',nodeId:'card'}]);
  assert(file.trace.some(row=>row.events.some(event=>event.event==='screen-image-unavailable'&&event.reason==='export-timeout')));
  assert(!JSON.stringify(file).includes('private-image-data'));
  f.start('fresh-run');assert.equal(f.client.textDiagnostic().lastAttempt.imageDiagnostics,undefined);
 }finally{f.client.close();}
});

test('UX Writer relays only pending scoped PNG reads and preserves a previous result through cancel',async()=>{
 const nativeRead={id:'read_1',kind:'ux-screen-images',screenIds:['card']};
 const base={id:'remote',nativeReadVersion};
 const validation={skillId:'ux-writer-v2',findings:[],coverageGaps:['Один экран проверен частично.'],unverifiedTexts:[]};
 const replies=[],f=setup({readNativeReadVersion:()=>nativeReadVersion,request:async(url,init)=>{
  if(url.endsWith('/runs')){
   assert.equal(init.headers[nativeReadHeader],nativeReadVersion);
   assert.equal(JSON.parse(init.body).report.facts.overlayScreens,undefined);
   return ok({run:{...base,status:'running',nativeRead}});
  }
  assert.ok(init.headers['X-Apollo-Input-Key']);
  replies.push(JSON.parse(init.body));
  return ok({run:{...base,status:'completed',validation}});
 }});
 const submit=id=>{
  const result=captured(id);
  result.textReport.facts.scopes=[{nodeId:'card',width:400,overlay:false}];
  assert.equal(f.start(id),true);
  assert.equal(f.sent.at(-1).nativeScreenRead,true);
  f.reply(id,result);
 };
 try{
  submit('first');await tick();
  const read=f.sent.find(message=>message.type==='v3-audit-read-screens');
  assert.deepEqual(read.scopeIds,['card']);
  f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:read.requestId,runId:'foreign',
   textScreens:[{scopeNodeId:'card',image:testPng}]});
  assert.equal(replies.length,0);
  f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:read.requestId,runId:'first',
   textScreens:[{scopeNodeId:'card',image:testPng}]});await tick();
  assert.deepEqual(replies[0],{id:nativeRead.id,kind:nativeRead.kind,results:[{scopeNodeId:'card',status:'available',image:testPng}]});
  const verify=f.sent.find(message=>message.type==='v3-audit-verify');
  f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:verify.requestId,runId:'first'});await tick();
  assert.deepEqual(f.client.snapshot('texts').originalPayload.validation,validation);
  submit('second');await tick();
  assert.equal(f.client.stop(),true);await tick();
  assert.deepEqual(replies[1],{id:nativeRead.id,kind:nativeRead.kind,status:'cancelled'});
  assert.equal(f.client.snapshot('texts').runId,'first');
  assert.equal(f.client.textDiagnostic().lastAttempt.requestId,'second');
  assert.equal(f.client.textDiagnostic().lastAttempt.status,'cancelled');
  assert.ok(!JSON.stringify(f.client.snapshot('texts')).includes(testPng));
  assert.ok(!JSON.stringify(f.client.textDiagnostic()).includes(testPng));
 }finally{f.client.close();}
});

function startUxText(f,id){
 const result=captured(id);
 result.textReport.facts.scopes=[{nodeId:'card',width:400,overlay:false}];
 assert.equal(f.start(id),true);
 f.reply(id,result);
}

for(const action of ['stop','close','invalidate','native-invalidate']){
 for(const optedIn of [true,false])test('UX Writer '+action+' with no PNG ticket '+(optedIn?'cancels the owned remote run':'keeps legacy local cancellation'),async()=>{
  const calls=[],f=setup({readNativeReadVersion:()=>optedIn?nativeReadVersion:null,pollDelay:1000,request:async(url,init)=>{
   calls.push({url,init});
   return ok({run:{id:'owned-run',status:'running',...(optedIn ? {nativeReadVersion} : {})}});
  }});
  try{
   startUxText(f,'local-run');await tick();
   assert.equal(calls.length,1);
   if(action==='native-invalidate')f.client.accept({type:'v3-audit-invalidated',schemaVersion:p.BRIDGE,runId:'local-run'});
   else f.client[action]();
   await tick();
   if(optedIn){
    assert.equal(calls.length,2);
    const [{init:start},cancel]=calls;
    assert.equal(cancel.url,calls[0].url+'/owned-run');
    assert.equal(cancel.init.method,'POST');
    assert.equal(cancel.init.headers['X-Apollo-Input-Key'],start.headers['X-Apollo-Input-Key']);
    assert.equal(cancel.init.keepalive,true);
    assert.equal(cancel.init.signal.aborted,false);
    assert.deepEqual(JSON.parse(cancel.init.body),{status:'cancelled'});
   }else{
    assert.equal(calls.length,1);
    assert.equal(calls[0].init.signal.aborted,true);
   }
  }finally{f.client.close();}
 });
}

test('UX Writer closes only the superseded run when its start response arrives after Stop',async()=>{
 const calls=[],launches=[],f=setup({readNativeReadVersion:()=>nativeReadVersion,pollDelay:1000,request:async(url,init)=>{
  calls.push({url,init});
  if(url.endsWith('/runs'))return new Promise(resolve=>launches.push(resolve));
  return ok({run:{id:'remote-old',status:'cancelled',nativeReadVersion}});
 }});
 try{
  startUxText(f,'old');await tick();
  assert.equal(f.client.stop(),true);
  assert.equal(calls[0].init.signal.aborted,false);
  assert.equal(f.client.textDiagnostic().lastAttempt.status,'cancelled');
  startUxText(f,'new');await tick();
  assert.equal(launches.length,2);
  launches[0](ok({run:{id:'remote-old',status:'running',nativeReadVersion}}));await tick();
  assert.equal(calls.length,3);
  assert.equal(calls[2].url,calls[0].url+'/remote-old');
  assert.equal(calls[2].init.headers['X-Apollo-Input-Key'],calls[0].init.headers['X-Apollo-Input-Key']);
  assert.notEqual(calls[2].init.headers['X-Apollo-Input-Key'],calls[1].init.headers['X-Apollo-Input-Key']);
  assert.deepEqual(JSON.parse(calls[2].init.body),{status:'cancelled'});
  assert.equal(f.client.textDiagnostic().lastAttempt.requestId,'new');
  assert.equal(f.client.busy(),true);
  launches[1](ok({run:{id:'remote-new',status:'failed',nativeReadVersion}}));await tick();
  assert.equal(f.client.busy(),false);
  assert.equal(calls.length,3);
 }finally{f.client.close();}
});

test('UX Writer sends a stale PNG receipt and cancels the run if that ticket just expired',async()=>{
 const ticket={id:'read_stale',kind:'ux-screen-images',screenIds:['card']};
 const base={id:'owned-run',status:'running',nativeReadVersion};
 const replies=[],f=setup({readNativeReadVersion:()=>nativeReadVersion,request:async(url,init)=>{
  if(url.endsWith('/runs'))return ok({run:{...base,nativeRead:ticket}});
  replies.push(JSON.parse(init.body));
  return replies.length===1?new Response(null,{status:409}):ok({run:{...base,status:'cancelled'}});
 }});
 try{
  startUxText(f,'stale-run');await tick();
  assert.ok(f.sent.some(message=>message.type==='v3-audit-read-screens'));
  f.client.invalidate();await tick();
  assert.deepEqual(replies,[{id:ticket.id,kind:ticket.kind,status:'stale'},{status:'cancelled'}]);
  assert.equal(f.client.textDiagnostic().lastAttempt.error,'AUDIT_SOURCE_CHANGED');
 }finally{f.client.close();}
});

test('UX Writer distinguishes relay fetch, decode, HTTP and Proxy maintenance',async()=>{
 const cases=[
  {request:async()=>{throw TypeError('raw-private-network-message');},phase:'fetch',code:'AUDIT_DATA_UNAVAILABLE'},
  {request:async()=>new Response('raw-private-non-json',{status:200}),phase:'decode',httpStatus:200,code:'AUDIT_DATA_UNAVAILABLE'},
  {request:async()=>new Response('raw-private-non-json',{status:502}),phase:'http',httpStatus:502,code:'AUDIT_DATA_UNAVAILABLE'},
  {request:async()=>Response.json({success:false,code:'CODE_UPDATE_IN_PROGRESS',error:'raw-private-maintenance'},{status:503}),
   phase:'http',httpStatus:503,code:'CODE_UPDATE_IN_PROGRESS'},
  {request:async()=>Response.json({error:'AUDIT_DATA_PACKAGE_MISSING'},{status:503}),
   phase:'http',httpStatus:503,code:'AUDIT_DATA_PACKAGE_MISSING'},
 ];
 for(const scenario of cases){
  const f=setup({request:scenario.request});
  try{
   f.start('relay');
   f.client.accept({type:'v3-audit-data-request',schemaVersion:p.VERSION,requestId:'manifest-read',ownerRequestId:'relay',operation:'manifest'});
   await tick();
   const reply=f.sent.find(message=>message.type==='v3-audit-data-response');
   assert(reply);
   f.client.accept({type:'v3-audit-error',schemaVersion:p.BRIDGE,requestId:'relay',code:reply.error});
   const diagnostic=f.client.textDiagnostic();
   assert.equal(diagnostic.lastAttempt.error,scenario.code);
   assert.deepEqual(diagnostic.lastAttempt.dataReadFailure,{operation:'manifest',phase:scenario.phase,httpStatus:scenario.httpStatus,code:scenario.code});
   assert.ok(!JSON.stringify(diagnostic).includes('raw-private'));
   const error=f.client.getState().error;
   if(scenario.code==='CODE_UPDATE_IN_PROGRESS')assert.match(error,/Proxy обновляется/);
   else if(scenario.code==='AUDIT_DATA_PACKAGE_MISSING')assert.match(error,/нет пакета данных/);
   else assert.equal(error,'Не удалось получить данные проверки от Proxy. Повтори проверку.');
  }finally{f.client.close();}
 }
});

test('UX Writer reports only accepted finding counts and safe source-change facts for the current attempt',async()=>{
 const privateValue='synthetic-private-content';
 const reply=priority=>({nodeId:'text',priority,category:'Гигиена макета · '+privateValue,message:privateValue,
  sources:[{path:'scripts/check.py',ruleId:privateValue},{path:'scripts/check.py',ruleId:'repeat'},{path:privateValue}]});
 const validation={skillId:'ux-writer-v2',coverageGaps:[],findings:[reply('info'),reply('error'),reply('warning')],
  unverifiedTexts:[{nodeId:'text',reason:privateValue}]};
 const f=setup({request:async()=>ok({run:{id:'remote',status:'completed',validation}})});
 function startResult(id){
  const result=captured(id);
  result.textReport.facts.scopes=[{nodeId:'card',name:privateValue,width:400,overlay:false}];
  result.textReport.facts.texts[0].text=privateValue;
  f.start(id);f.reply(id,result);
 }
 try{
  startResult('verified');await tick();
  const verify=f.sent.find(message=>message.type==='v3-audit-verify');
  f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:verify.requestId,runId:'verified'});await tick();
  const report=f.client.textDiagnostic();
  assert.deepEqual(report.lastAttempt.findingSummary,{info:1,error:1,warning:1,unverified:1,
   categories:{'гигиена макета':{info:1,error:1,warning:1}},sources:{'scripts/check.py':{info:1,error:1,warning:1}}});
  assert.ok(!JSON.stringify(report.lastAttempt).includes(privateValue));
  assert.equal(report.result.findings[0].before,privateValue);
  assert.equal(report.result.findings[0].message,privateValue);

  startResult('changed');await tick();
  const barrier=f.sent.find(message=>message.type==='v3-audit-verify'&&message.runId==='changed');
  f.client.accept({type:'v3-audit-operation-error',schemaVersion:p.BRIDGE,requestId:barrier.requestId,runId:'changed',code:'AUDIT_SOURCE_CHANGED',
   sourceChange:{reason:'identity-unavailable',stage:'operation',nodeId:privateValue,fields:['mainComponent',privateValue,'mainComponent']}});
  await tick();
  const failed=f.client.textDiagnostic();
  assert.equal(failed.lastAttempt.requestId,'changed');
  assert.deepEqual(failed.lastAttempt.sourceChange,{reason:'identity-unavailable',stage:'operation',fields:['mainComponent']});
  assert.equal(failed.lastAttempt.findingSummary,undefined);
  assert.ok(!JSON.stringify(failed).includes(privateValue));
  assert.match(f.client.getState().error,/Не удалось подтвердить актуальность области/);
  assert.equal(f.client.getState().texts.runId,'verified');
  assert.equal(f.client.getState().texts.stale,true);

  f.start('capture-failed');
  f.client.accept({type:'v3-audit-error',schemaVersion:p.BRIDGE,requestId:'capture-failed',code:'AUDIT_SOURCE_CHANGED',
   sourceChange:{reason:'observed-facts-changed',stage:'capture',nodeId:privateValue,fields:['characters',privateValue]}});
  assert.deepEqual(f.client.textDiagnostic().lastAttempt.sourceChange,{reason:'observed-facts-changed',stage:'capture',fields:['characters']});
 }finally{f.client.close();}
});


test('editorial diagnostics keep reviewed host steps, context codes and role failures across all three skills',()=>{
 const {readEditorialRunDetails}=require('../src/skills/shared/editorial-diagnostics');
 const schemaVersion='apollo.editorial-run-diagnostics.v1';
 const key='sk-fixture-protected-key',skillRevision='b'.repeat(40);
 const ux={schemaVersion,skillId:'ux-writer-v2',phase:'role_assignment',status:'failed',provider:'codex',
  skillRevision,model:'gpt-5.6-sol',
  steps:[{phase:'approval',status:'completed'},{phase:'role_assignment',status:'failed',code:'UX_WRITER_RESPONSE_INVALID',input:key}],
  failure:{code:'UX_WRITER_RESPONSE_INVALID',reason:'role-assignment-missing-node',rowNumber:1,field:'group',key}};
 const zero={attempts:0,completed:0,inputTexts:0};
 const read=readEditorialRunDetails({editorialDiagnostics:ux,editorialCheck:zero},'ux-writer-v2');
 assert.deepEqual(read.editorialCheck,zero);
 assert.deepEqual(read.editorialDiagnostics.failure,{code:'UX_WRITER_RESPONSE_INVALID',reason:'role-assignment-missing-node'});
 assert.deepEqual(read.editorialDiagnostics.steps,[ux.steps[0],{phase:'role_assignment',status:'failed',code:'UX_WRITER_RESPONSE_INVALID'}]);
 assert.equal(read.editorialDiagnostics.skillRevision,skillRevision);
 const scriptEvidence={dataId:'c'.repeat(64),scriptSha256:'d'.repeat(64),scriptFile:'scripts/check.py'};
 const projected=readEditorialRunDetails({editorialDiagnostics:{...ux,...scriptEvidence,raw:key}},'ux-writer-v2').editorialDiagnostics;
 assert.deepEqual(Object.fromEntries(Object.keys(scriptEvidence).map(name=>[name,projected[name]])),scriptEvidence);
 assert.equal(readEditorialRunDetails({editorialDiagnostics:{...ux,...scriptEvidence,dataId:[scriptEvidence.dataId]}},
  'ux-writer-v2').editorialDiagnostics.scriptFile,undefined);
 assert(!JSON.stringify(read).includes(key));
 const inFlight={schemaVersion,skillId:'ux-writer-v2',phase:'primary_check',status:'running',
  steps:[{phase:'primary_check',status:'started'}]};
 assert.deepEqual(readEditorialRunDetails({editorialDiagnostics:inFlight},'ux-writer-v2').editorialDiagnostics,inFlight);
 for(const [skillId,outcome,reasonCode] of [['task-passport','brief_insufficient','TASK_PASSPORT_BRIEF_INSUFFICIENT'],
    ['text-reviewer','stopped','passport_missing']]){
  const diagnostic={schemaVersion,skillId,phase:'context_gate',status:'completed',outcome,
   steps:[{phase:'context_gate',status:'stopped'}],reasonCodes:[reasonCode]};
  assert.deepEqual(readEditorialRunDetails({editorialDiagnostics:diagnostic,editorialCheck:zero},skillId),{editorialDiagnostics:diagnostic});
  assert.deepEqual(readEditorialRunDetails({},skillId),{});
  assert.deepEqual(readEditorialRunDetails({editorialDiagnostics:{...diagnostic,schemaVersion:'future'}},skillId),{});
 }
});

test('failed later screen exports only its current checkpoint and never enables replacements',async()=>{
 const capture=captured('partial');capture.textReport.facts.texts[0].scopeNodeId='card';capture.textReport.facts.scopes=[{nodeId:'card',name:'Synthetic'}];
 const partialValidation={skillId:'ux-writer-v2',coverage:{status:'partial',screens:1,texts:1},coverageGaps:[],findings:[{nodeId:'text',priority:'warning',category:'Типографика',message:'Исправить',replacement:'Новый текст',sources:[source]}]};
 const f=setup({request:async()=>ok({run:{id:'partial-remote',status:'failed',error:{code:'UX_WRITER_RESPONSE_INVALID'},partialValidation}})});
 try{
  f.start('partial');f.reply('partial',capture);await tick();
  assert.equal(f.client.getState().texts.result,null);assert.equal(await f.client.replaceTexts(['text']),false);
  const diag=f.client.textDiagnostic();assert.equal(diag.result.status,'failed');assert.equal(diag.result.coverage.status,'partial');
  assert.equal(diag.result.findings[0].before,'Тест');assert.equal(diag.result.findings[0].screenId,'card');assert.deepEqual(diag.result.findings[0].sources,[source]);
  assert.deepEqual(f.client.snapshot('texts').partialPayload.validation,partialValidation);
  f.start('new');assert.equal(f.client.textDiagnostic().result,undefined);
 }finally{f.client.close();}
});

test('provider diagnostics preserve unknown usage, typed failure and safe timings without raw responses',()=>{
 const {readEditorialRunDetails}=require('../src/skills/shared/editorial-diagnostics');
 const call={phase:'role_assignment',status:'failed',scopeNodeIds:['1:1'],index:1,attempt:1,durationMs:30,provider:'openrouter',model:'synthetic',
  inputTokens:10,cachedInputTokens:null,outputTokens:0,cost:0.001,costSource:'provider',finishReason:'length',choicePresent:true,contentPresent:true,refusalPresent:false,
  failure:{code:'UX_WRITER_RESPONSE_INVALID',reason:'PROVIDER_FINISH_LENGTH',raw:'sk-secret'},raw:'sk-secret'};
 const input={schemaVersion:'apollo.editorial-run-diagnostics.v1',skillId:'ux-writer-v2',phase:'role_assignment',status:'failed',providerCalls:[call],
  spans:[{phase:'capture',status:'completed',scopeNodeIds:['1:1'],durationMs:20}],totalScreens:2,screens:[{scopeNodeId:'1:1',status:'completed',texts:1},{scopeNodeId:'1:2',status:'failed',code:'UX_WRITER_RESPONSE_INVALID',reason:'sk-secret'}]};
 const view=readEditorialRunDetails({editorialDiagnostics:input},'ux-writer-v2').editorialDiagnostics;
 assert.equal(view.providerCalls[0].cachedInputTokens,null);assert.equal(view.providerCalls[0].outputTokens,0);assert.equal(view.providerCalls[0].durationMs,30);assert.equal(view.providerCalls[0].cost,0.001);assert.equal(view.providerCalls[0].failure.reason,'PROVIDER_FINISH_LENGTH');
 assert.equal(view.spans[0].phase,'capture');assert.equal(view.totalScreens,2);assert.equal(view.screens.length,2);assert(!JSON.stringify(view).includes('sk-secret'));
});

test('composite editorial categories keep each tag and a single finding priority count',async()=>{
 const validation={skillId:'ux-writer-v2',coverageGaps:[],coverage:{status:'partial',screens:11,totalScreens:11,visibilityVerifiedScreens:10,texts:186},findings:[
 {nodeId:'text',priority:'error',category:'Редполитика; Паттерн',message:'One',replacement:null,sources:[source]},
 {nodeId:'text',priority:'warning',category:'Орфография; Типографика · Орфография',message:'Two',replacement:null,sources:[source]}]};
 const f=setup({request:async()=>ok({run:{id:'categories',status:'completed',validation,partialValidation:{...validation,coverage:{status:'partial',screens:10}}}})});
 try{
  f.start('categories');const cap=captured('categories');cap.textReport.facts.scopes=[{nodeId:'scope',name:'Synthetic'}];f.reply('categories',cap);await tick();const verify=f.sent.find(m=>m.type==='v3-audit-verify');assert(verify,JSON.stringify(f.client.textDiagnostic()));f.client.accept({type:'v3-audit-operation-result',schemaVersion:p.BRIDGE,requestId:verify.requestId,runId:'categories'});await tick();
  const diag=f.client.textDiagnostic();assert.equal(diag.lastAttempt.findingSummary.error,1);assert.equal(diag.lastAttempt.findingSummary.warning,1);assert.deepEqual(diag.lastAttempt.findingSummary.categories,{'редполитика':{info:0,error:1,warning:0},'паттерны':{info:0,error:1,warning:0},'орфография':{info:0,error:0,warning:1},'типографика':{info:0,error:0,warning:1}});assert.equal(diag.result.coverage.screens,11);assert.equal(diag.result.coverage.visibilityVerifiedScreens,10);assert.equal(f.client.snapshot('texts').partialPayload,null);
 }finally{f.client.close();}
});
