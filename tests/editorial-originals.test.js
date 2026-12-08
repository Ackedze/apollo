const test=require('node:test'), assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {taskPassportEditorial}=require('../scripts/task-passport-editorial.cjs');
const {collectOriginalPassport,originalImages}=require('../src/skills/task-passport/editorial-native');
const {collectOriginalReview,captureOriginalReviewImages,renderOriginalReview}=require('../src/skills/text-reviewer/editorial-native');
const {createTaskPassportBridge}=require('../src/skills/task-passport/native');
const {createTaskPassportClient}=require('../src/skills/task-passport/client');
const {WIRE_V2:passportLegacyWire,WIRE_V3:passportWire,WIRE_V4:passportV07Wire,freeBriefError,originalPassportView}=require('../src/skills/task-passport/protocol');
const {createTextReviewerBridge}=require('../src/skills/text-reviewer/native');
const {createTextReviewerClient}=require('../src/skills/text-reviewer/client');
const {originalReviewPresentation}=require('../src/skills/text-reviewer/review-original');
const {WIRE:reviewStatusWire,WIRE_V2:reviewLegacyWire,WIRE_V3:reviewWire,WIRE_V4:visualReviewWire}=require('../src/skills/text-reviewer/protocol');
const {ORIGINALS_REVISION,PASSPORT_V07_REVISION,originalScripts,passportV07Scripts,originalProfile}=require('../src/skills/shared/editorial-profile');
const {VERSION:readVersion,HEADER:readHeader}=require('../src/skills/shared/editorial-native-read');

const namespace='neuroredakciya';
const smallPng='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=';
function scene() {
  let nextId=0;
  const nodes=new Map();
  function make(type,name='') {
    const data=new Map();
    const node={id:'1:'+ ++nextId,type,name,visible:true,children:[],parent:null,width:400,height:640,
      x:0,y:0,fontSize:16,characters:'',
      get absoluteBoundingBox(){const {x,y,width,height}=this;return {x,y,width,height};},
      get absoluteTransform(){return [[1,0,this.x],[0,1,this.y]];},
      findAll(test){return this.children.flatMap(child=>[...(test(child)?[child]:[]),...child.findAll(test)]);},
      appendChild(child){this.insertChild(this.children.length,child);},
      insertChild(index,child){if(child.parent) child.parent.children.splice(child.parent.children.indexOf(child),1);
        this.children.splice(index,0,child); child.parent=this;},
      remove(){for(const child of this.children.slice()) child.remove();
        if(this.parent) this.parent.children.splice(this.parent.children.indexOf(this),1);
        this.parent=null;this.removed=true;},
      setSharedPluginData(ns,key,value){data.set(ns+':'+key,value);},
      getSharedPluginData(ns,key){return data.get(ns+':'+key) || '';},
      setPluginData(key,value){data.set(key,value);},
      getPluginData(key){return data.get(key) || '';},
      resize(width,height){this.width=width;this.height=height;},
      async exportAsync(){return Buffer.from(smallPng,'base64');},
    };
    nodes.set(node.id,node);
    return node;
  }
  const page=make('PAGE','Тест'), first=make('FRAME','Экран 1'), second=make('FRAME','Экран 2');
  second.x=510; page.appendChild(first); page.appendChild(second); page.selection=[second,first];
  const api={currentPage:page,fileKey:'test',async getNodeByIdAsync(id){return nodes.get(id);},async loadFontAsync(){},
    base64Encode:bytes=>Buffer.from(bytes).toString('base64'),
    createFrame(){const node=make('FRAME');page.appendChild(node);return node;},
    createText(){const node=make('TEXT');page.appendChild(node);return node;},
  };
  return {api,page,first,second,make};
}
const quiet=()=>{};

test('Reviewer captures the selected section first and keeps the collector screen order and missing image receipts',async t=>{
 const {api,page,first,second,make}=scene();
 const section=make('SECTION','Секция флоу');
 page.appendChild(section);section.appendChild(first);section.appendChild(second);
 const calls=[];
 for(const node of [page,section,first,second])node.exportAsync=async()=>{
  calls.push(node.id);
  if(node===second)throw Error('unavailable');
  return Buffer.from(smallPng,'base64');
 };
 const capture={roots:[section],nodes:[second,first],original:{section:{id:section.id}}};
 let finishOverview, failScreen, markScreenStarted;
 const overview=new Promise(resolve=>{finishOverview=resolve;});
 const nextScreen=new Promise((resolve,reject)=>{failScreen=reject;});
 const screenStarted=new Promise(resolve=>{markScreenStarted=resolve;});
 for(const [node,task] of [[section,overview],[second,nextScreen]])node.exportAsync=()=>{
  calls.push(node.id);
  if(node===second)markScreenStarted();
  return task;
 };
 const pending=captureOriginalReviewImages(api,capture,quiet,true);
 await new Promise(setImmediate);
 assert.deepEqual(calls,[section.id]);
 const start=Date.now();
 const clock=t.mock.method(Date,'now',()=>start+13_000);
 finishOverview(Buffer.from(smallPng,'base64'));
 await screenStarted;
 assert.deepEqual(calls,[section.id,second.id]);
 failScreen(Error('unavailable'));
 const result=await pending;
 clock.mock.restore();
 assert.deepEqual(calls,[section.id,second.id,first.id]);
 assert.equal(result.sectionImage.sectionId,section.id);
 assert.equal(result.sectionImage.status,'available');
 assert.deepEqual(result.screenshots.map(({screenId,status})=>[screenId,status]),
  [[second.id,'unavailable'],[first.id,'available']]);
 calls.length=0;
 assert.equal((await captureOriginalReviewImages(api,capture,quiet,false)).sectionImage,undefined);
 assert.deepEqual(calls,[second.id,first.id]);
 calls.length=0;
 delete page.exportAsync;
 const frames={...capture,roots:[first,second],original:{section:{id:page.id}}};
 const missingSection=await captureOriginalReviewImages(api,frames,quiet,true);
 assert.equal(missingSection.sectionImage.sectionId,page.id);
 assert.equal(missingSection.sectionImage.status,'unavailable');
 assert.equal(missingSection.sectionImage.image,null);
 assert.deepEqual(calls,[second.id,first.id]);
 section.exportAsync=async()=>{throw Error('unavailable');};
 const unavailable=await captureOriginalReviewImages(api,capture,quiet,true);
 assert.deepEqual([unavailable.sectionImage.sectionId,unavailable.sectionImage.status,unavailable.sectionImage.image],
  [section.id,'unavailable',null]);
 assert.ok(unavailable.sectionImage.reason);
 const fullSize=Buffer.alloc(2*1024**2+1);
 Buffer.from(smallPng,'base64').copy(fullSize);
 fullSize.writeUInt32BE(2048,16);
 first.exportAsync=async options=>{
  assert.equal(options.constraint.value,1);
  return fullSize;
 };
 const single={roots:[first],nodes:[first],original:{section:{id:first.id}}};
 const full=await captureOriginalReviewImages(api,single,quiet,true);
 const dataUri='data:image/png;base64,'+fullSize.toString('base64');
 assert.equal(full.sectionImage.image,dataUri);
 assert.equal(full.screenshots[0].image,dataUri);
});

const byType=(page,type)=>page.children.filter(node=>node.getSharedPluginData(namespace,'type')===type);
function profile(wire) {
  if (wire===passportV07Wire) return {schemaVersion:wire,skillVersion:'0.7.0',originalRevision:PASSPORT_V07_REVISION,
    collectorSha256:passportV07Scripts['task-passport/scripts/collect_flow.js'],
    rendererSha256:passportV07Scripts['task-passport/scripts/render_passport.js']};
  const passport=wire===passportWire;
  return {schemaVersion:wire,originalRevision:ORIGINALS_REVISION,skillVersion:passport?'0.6.0':'0.5.0',
    collectorSha256:originalScripts[passport?'task-passport/scripts/collect_flow.js':'text-reviewer/scripts/collect_review.js'],
    rendererSha256:originalScripts[passport?'task-passport/scripts/render_passport.js':'text-reviewer/scripts/render_review.js']};
}
function reviewFor(screens) {
  return {
    flowName:'=Сценарий "перевода"',run:1,date:'04.12.2026',verdict:'classic',reason:'Второй экран недоступен',
    textOnlyReadiness:'mixed',coverage:{label:'partial',total:screens.length,reviewed:1,limitations:['Нет снимка второго экрана']},
    requirements:[{requirement:'Условие\nкомиссии',status:'частично',screenId:screens[0].id,evidence:'«Тариф»'}],
    screenIds:screens.map(screen=>screen.id),
    screens:screens.map(({id,name},i)=>({id,name,status:i?'not-checked':'checked-partial',recs:[]})),
    flowRecs:[{screenId:null,check:'Флоу',criterion:'Явные переходы',issue:'Уточнить порядок',source:'Макет',
      confidence:'низкая',how:'question',action:'задать вопрос',signal:'info',repeat:false}],
    toFastTrack:[],sinceLast:null,agentStats:{given:0,asRecommended:0,ownWay:0,notFixed:0},
    history:[{run:1,date:'04.12.2026',verdict:'classic',red:0,yellow:0,nonText:0}],state:{run:1},
  };
}

function bridge(make,api,kind,scripts) {
  let next=0;
  const pending=new Map();
  const port=make({api,scripts,passportScripts:scripts,
    hash:input=>createHash('sha256').update(JSON.stringify(input)).digest('hex'),
    post:reply=>pending.get(reply.requestId)(reply)});
  const call=(schemaVersion,operation,payload)=>{
    const requestId='fixture-'+ ++next;
    const wait=new Promise(resolve=>{
      pending.set(requestId,reply=>{pending.delete(requestId);resolve(reply);});
      port.accept({schemaVersion,type:kind+'-request',requestId,operation,payload});
    });
    return Object.assign(wait,{requestId});
  };
  call.notify=(schemaVersion,operation,requestId,payload)=>
    port.accept({schemaVersion,type:kind+'-request',requestId,operation,payload});
  return call;
}

function configuredOriginals() {
  const configured=taskPassportEditorial(require('node:path').resolve(__dirname,'..'));
  if (!configured?.inputs?.originals) {
    assert.equal(process.env.APOLLO_EDITORIAL_ORIGINALS_ROOT,undefined);
    return null;
  }
  let wrapper;
  configured.plugin.setup({onLoad(_filter,load){wrapper=load().contents;}});
  const exports={};
  new Function('exports',wrapper)(exports);
  assert.equal(exports.originals.revision,configured.inputs.originals.revision);
  return exports;
}

test('visual Reviewer supplies report labels for blank Figma names and preserves screen identity',async t=>{
  const reviewerCurrent=configuredOriginals()?.reviewerCurrent;
  if (!reviewerCurrent) return t.skip('Pinned visual Reviewer collector was not configured');
  const {api,page,first,second,make}=scene();
  const section=make('SECTION','   ');
  first.name='';
  second.name='  Точное имя  ';
  page.appendChild(section);
  section.appendChild(first);
  section.appendChild(second);
  const binding={page,fileKey:api.fileKey,selection:[section],edition:reviewerCurrent};
  let collected;
  const collect=async(...args)=>{
    const response=await reviewerCurrent.reviewCollect(...args);
    collected=JSON.parse(response);
    return response;
  };
  const {original,nodes}=await collectOriginalReview(api,binding,collect);
  assert.equal(collected.section.name,'   ');
  assert.equal(collected.screens[0].name,'');
  assert.deepEqual(original.section,{id:section.id,name:'Выбранный флоу'});
  assert.deepEqual(original.screens.map(({id,name})=>({id,name})),
    [{id:first.id,name:'Экран 1'},{id:second.id,name:'  Точное имя  '}]);
  assert.deepEqual(nodes.map(node=>[node.id,node.name]),[[first.id,''],[second.id,'  Точное имя  ']]);
  assert.equal(section.name,'   ');
});

test('Reviewer visual contract verifies the original projection and preserves prior IDs through native save',async t=>{
  const fixturePath=process.env.APOLLO_REVIEWER_VISUAL_WIRE_FIXTURE;
  if (!fixturePath) return t.skip('Proxy-produced Reviewer visual fixture was not configured');
  const {statusEntry,request,expectedResult}=require(fixturePath);
  const {reviewerCurrent}=configuredOriginals();
  assert.equal(reviewerCurrent.revision,statusEntry.originalRevision);
  const status={schemaVersions:[reviewLegacyWire,visualReviewWire],originals:[statusEntry]};
  assert.deepEqual(originalProfile(status,visualReviewWire),statusEntry);
  for (const name of ['collectorSha256','rendererSha256','visualInputSha256','checkerSha256','packageId']) {
    assert.equal(originalProfile({...status,originals:[{...statusEntry,[name]:'wrong'}]},visualReviewWire),null);
  }

  const {review,renderInput,csv}=expectedResult;
  const {api,page,first,second,make}=scene();
  const getNode=api.getNodeByIdAsync;
  for (const [index,node] of [first,second].entries()) {
    node.id=request.capture.screens[index].id;
    node.name=request.capture.screens[index].name;
  }
  const section=make('SECTION',request.capture.section.name);
  section.id=request.capture.section.id;
  page.appendChild(section);section.appendChild(first);section.appendChild(second);
  const passport=make('FRAME',request.capture.passport.name);
  passport.id=request.capture.passport.id;
  passport.setSharedPluginData(namespace,'type','task-passport');
  page.appendChild(passport);page.selection=[section];
  api.getNodeByIdAsync=id=>[first,second,section,passport].find(node=>node.id===id) || getNode(id);
  const capture={page,original:request.capture,nodes:[first,second]};
  const images={sectionImage:request.sectionImage,screenshots:request.images};
  const projectedInput=JSON.stringify(renderInput);
  assert.deepEqual(originalReviewPresentation(capture,review,reviewerCurrent,{renderInput:projectedInput,images}).view.review,review);
  assert.throws(()=>originalReviewPresentation(capture,review,reviewerCurrent,{renderInput:JSON.stringify(review),images}),/RESPONSE_INVALID/);
  assert.throws(()=>originalReviewPresentation(capture,review,reviewerCurrent,{renderInput:projectedInput,
    images:{...images,sectionImage:{image:null}}}),/RESPONSE_INVALID/);
  assert.equal(originalReviewPresentation(capture,review,reviewerCurrent,{renderInput:projectedInput,images}).csv,csv);

  const prior=make('FRAME');page.appendChild(prior);
  prior.setSharedPluginData(namespace,'type','text-review-summary');
  prior.setSharedPluginData(namespace,'screens',review.screenIds.slice().sort().join(','));
  prior.setSharedPluginData(namespace,'state',JSON.stringify(renderInput.state));
  const priorCard=make('FRAME');prior.appendChild(priorCard);
  priorCard.setSharedPluginData(namespace,'type','text-review-screen');
  priorCard.setSharedPluginData(namespace,'screen',second.id);
  const metadata={run:review.run,history:review.history};
  const save=()=>renderOriginalReview(api,capture,structuredClone(renderInput),reviewerCurrent.reviewRender,quiet,metadata);
  assert.deepEqual(await save(),{frameId:prior.id});
  const cards=byType(prior,'text-review-screen').map(node=>node.id);
  assert.equal(cards.length,review.screens.length);
  assert.ok(cards.includes(priorCard.id));
  assert.deepEqual(await save(),{frameId:prior.id});
  assert.deepEqual(byType(prior,'text-review-screen').map(node=>node.id),cards);
  const stored=JSON.parse(prior.getSharedPluginData(namespace,'state'));
  assert.deepEqual(stored.items,review.state.items);
  assert.deepEqual(stored.apolloReviewV4,metadata);
  assert.ok(renderInput.state.items.every(before=>stored.items.some(item=>item.id===before.id)));

  const longText=make('TEXT','Длинный исходный текст');
  longText.characters='Дословная цитата. '+'а'.repeat(66000);
  first.appendChild(longText);
  const edition={...reviewerCurrent,reviewCollect:(_api,_passport,textIds)=>{
    const flow=structuredClone(request.capture);
    if (textIds.includes(first.id)) flow.screens[0].texts=[{t:longText.characters.slice(0,400),size:16,layer:longText.name,x:0,y:0}];
    return JSON.stringify(flow);
  }};
  const call=bridge(createTextReviewerBridge,api,'text-reviewer',{reviewerCurrent:edition});
  const {result:initial}=await call(reviewLegacyWire,'inspect',{platform:'ab',probeOriginal:true});
  assert.equal(initial.reviewerCurrentRevision,statusEntry.originalRevision);
  assert.equal(initial.status,'capabilities');
  const {result:current}=await call(visualReviewWire,'inspect',{platform:'ab',scopeId:initial.scopeId});
  const {result:captured}=await call(visualReviewWire,'capture',{platform:'ab',scopeId:current.scopeId});
  assert.equal(captured.data.sectionImage.sectionId,section.id);
  assert.deepEqual(captured.data.screenshots.map(row=>row.screenId),review.screenIds);
  assert.equal(captured.data.uxWriterScope,null);
  const read=()=>call(visualReviewWire,'read-texts',{captureId:captured.captureId,revision:captured.data.scope.revision,screenIds:[first.id]});
  const texts=await read();
  assert.deepEqual(texts.result.map(row=>[row.status,row.texts[0].t]),[['available',longText.characters.slice(0,400)]]);
  const before=longText.characters;
  longText.characters+='!';
  assert.equal((await read()).error,'TEXT_REVIEWER_STALE');
  longText.characters=before;
  const accepted={captureId:captured.captureId,review,renderInput,csv};
  const refused=await call(visualReviewWire,'accept-original',{...accepted,csv:'different'});
  assert.equal(refused.error,'TEXT_REVIEWER_RESPONSE_INVALID');
  const {result:verified}=await call(visualReviewWire,'accept-original',accepted);
  assert.equal(verified.csv,csv);
  const {result:saved}=await call(visualReviewWire,'save',{captureId:captured.captureId,platform:'ab'});
  assert.equal(saved.frameId,prior.id);
});

test('Reviewer exports the visual wire, upload stage and only safe admission codes',async t=>{
  const fixturePath=process.env.APOLLO_REVIEWER_VISUAL_WIRE_FIXTURE;
  if (!fixturePath) return t.skip('Proxy-produced Reviewer visual fixture was not configured');
  const {statusEntry,request}=require(fixturePath);
  const contentType='application/vnd.apollo.text-reviewer.v4+json';
  const status={schemaVersion:reviewStatusWire,schemaVersions:[reviewLegacyWire,visualReviewWire],
    available:true,originals:[statusEntry],reviewerBody:contentType};
  const exported=[];
  t.mock.method(URL,'createObjectURL',blob=>{exported.push(blob);return 'blob:reviewer-diagnostic';});
  const before=globalThis.document;
  globalThis.document={createElement:()=>({click(){}})};
  t.after(()=>{if(before===undefined)delete globalThis.document;else globalThis.document=before;});
  let client,reason;
  client=createTextReviewerClient({endpoint:'http://fixture',send(message){
    const result=message.operation==='inspect'?
      {status:'ready',scopeId:'fixture',reviewerCurrentRevision:statusEntry.originalRevision}:
      {status:'ready',captureId:'fixture',data:{flow:request.capture,screenshots:request.images,sectionImage:request.sectionImage}};
    client.accept({type:'text-reviewer-reply',requestId:message.requestId,result});
  },async request(url,options){
    if(url.endsWith('/status'))return Response.json(status);
    assert.equal(options.headers['Content-Type'],contentType);
    assert.equal(JSON.parse(options.body).schemaVersion,visualReviewWire);
    return Response.json({error:'TEXT_REVIEWER_INPUT_INVALID',reason,details:'private-capture'},{status:400});
  }});
  client.shown(true);
  await new Promise(setImmediate);
  for(const [value,expected] of [['INPUT_SECTION_SCOPE','INPUT_SECTION_SCOPE'],['private-capture',undefined]]){
    reason=value;
    await client.start();
    client.downloadDiagnostic();
    const bytes=await exported.at(-1).text(), attempt=JSON.parse(bytes).lastAttempt;
    assert.equal(attempt.phase,'uploading');
    assert.equal(attempt.error,'TEXT_REVIEWER_INPUT_INVALID');
    assert.deepEqual(attempt.transport,{schemaVersion:visualReviewWire,httpStatus:400,...(expected?{reason:expected}:{})});
    assert.doesNotMatch(bytes,/private-capture|data:image\/png/);
  }
});

function passportDraft(capture) {
  return {status:'draft',passport:{flowIds:capture.flow.flowIds,title:'Паспорт задачи',
    subtitle:'Тестовый флоу',status:'Черновик',sections:[{name:'Паспорт',rows:[{label:'Статус',value:'Черновик',source:'none'}]}]}};
}

test('screenshot capture attaches a fact to each exact screen and preserves missing results',async()=>{
  const {api,first,second}=scene();
  second.exportAsync=async()=>{throw Error('cannot export');};
  assert.deepEqual(await originalImages(api,[first,second],quiet),[
    {screenId:first.id,status:'available',image:'data:image/png;base64,'+smallPng,reason:null},
    {screenId:second.id,status:'unavailable',image:null,reason:'Figma не вернула снимок экрана.'},
  ]);
  await assert.rejects(originalImages(api,[first],()=>{throw Error('stale');}),/stale/);
});

test('screenshots use render bounds and validate the actual PNG before sending it to Proxy',async()=>{
  const {api,first,second}=scene();
  first.absoluteRenderBounds={width:2400,height:1020};
  const scales=[];
  const oversized=Buffer.from(smallPng,'base64');
  oversized.writeUInt32BE(1601,16);
  first.exportAsync=async ({constraint})=>{
    scales.push(constraint.value);
    return scales.length===1 ? oversized : Buffer.from(smallPng,'base64');
  };
  second.exportAsync=async()=>Uint8Array.of(1,2,3);
  const [recovered,invalid]=await originalImages(api,[first,second],quiet);
  assert.deepEqual(scales,[2/3,2/3*(1599/1601)]);
  assert.deepEqual(recovered,{screenId:first.id,status:'available',image:'data:image/png;base64,'+smallPng,reason:null});
  assert.deepEqual(invalid,{screenId:second.id,status:'unavailable',image:null,reason:'Figma вернула некорректный PNG.'});

  // Invalidating the capture while exporting must prevent a second Figma call.
  let changed=false;
  first.exportAsync=async()=>{scales.push('first');changed=true;return oversized;};
  await assert.rejects(originalImages(api,[first],()=>{if(changed)throw Error('stale');}),/stale/);
  assert.equal(scales.length,3);

  let attempts=0;
  second.exportAsync=async()=>{attempts++;return oversized;};
  assert.deepEqual(await originalImages(api,[second],quiet),[
    {screenId:second.id,status:'unavailable',image:null,reason:'Сторона снимка превышает 1600 пикселей.'},
  ]);
  assert.equal(attempts,2);
});

test('the v3 status matches both script pins and never upgrades merely by version',()=>{
  const offered=profile(passportWire);
  const old={schemaVersions:[passportLegacyWire],skillVersion:'0.6.0'};
  assert.equal(originalProfile(old,passportWire),null);
  const expected={schemaVersions:[passportLegacyWire,passportWire],originals:[offered]};
  assert.equal(originalProfile(expected,passportWire),offered);
  assert.equal(originalProfile({...expected,originals:[offered,{...offered}]},passportWire),null);
  for(const field of ['collectorSha256','rendererSha256','originalRevision','skillVersion']) {
    assert.equal(originalProfile({...expected,originals:[{...offered,[field]:'wrong'}]},passportWire),null);
  }
});

test('Passport 0.7 uses a single short brief while legacy negotiation keeps its own pins',async()=>{
  const current=profile(passportV07Wire), reviewer=profile(reviewWire);
  const status={schemaVersions:[passportLegacyWire,passportV07Wire,reviewWire],originals:[current,reviewer]};
  assert.equal(originalProfile(status,passportV07Wire),current);
  assert.equal(originalProfile(status,reviewWire),reviewer);
  assert.equal(originalProfile(status,passportWire),null);
  assert.equal(freeBriefError('Обновляем оплату счетов компании перед открытием API2 123 456 789'),'');
  assert.ok(freeBriefError('Обновляем оплату счетов компании перед API2 123 456 789 100'));
  assert.equal(freeBriefError('Собрать платежи API2 ISO20022'),'');
  let client, transfer, nativeCapture;
  const requests=[];
  const flow={flowIds:['1:2'],screens:[{id:'1:2',name:'Экран'}],edges:[],screensWithoutOutgoing:[]};
  client=createTaskPassportClient({endpoint:'http://fixture',send(message){
    let result={originalsRevision:ORIGINALS_REVISION,passportV07Revision:PASSPORT_V07_REVISION};
    if (message.operation==='capture') {
      nativeCapture=message;
      result={captureId:'capture',snapshot:{name:'Экран',screens:flow.screens},flow,screenshots:[]};
    }
    client.accept({type:'task-passport-reply',requestId:message.requestId,result});
  },async request(url,init){
    requests.push(url);
    if (url.endsWith('/status')) return Response.json(status);
    transfer=JSON.parse(init.body);
    return Response.json({schemaVersion:passportV07Wire,skillVersion:'0.7.0',id:'run_81566461-e5b6-41c1-a499-e40a54186d57',
      status:'completed',result:{status:'clarification_required',passport:null,csv:null,links:[],questions:['Для кого меняется выписка?']}});
  }});
  await client.checkForm();
  assert.equal(client.getState().freeBrief,true);
  for (const bad of ['asdf','123','test','qwerty','test test','Редизайн 通知 通知 通知']) {
    client.editText(bad);
    await client.start();
    assert.equal(client.getState().briefText,bad);
    assert.ok(client.getState().error);
  }
  assert.equal(requests.length,1,'local validation rejects before capture or network');
  client.editText('Обновляем выписку\nhttps://www.figma.com/design/test/Макет?node-id=1-2');
  await client.start();
  assert.equal(nativeCapture.schemaVersion,passportV07Wire);
  assert.deepEqual(nativeCapture.payload.link,{fileKey:'test',nodeId:'1:2'});
  assert.equal(transfer.schemaVersion,passportV07Wire);
  assert.equal(transfer.brief,'Обновляем выписку');
  assert.equal(client.getState().result.status,'clarification_required');
  assert.equal(originalPassportView({status:'clarification_required',passport:null,csv:null,links:[],
    questions:['Для кого?', 'Зачем?']},flow,passportV07Wire),null);
});

test('Passport 0.7 resolves selection, a verified page link and the only named section in that order',async t=>{
  const scripts=configuredOriginals();
  if (!scripts?.passportV07) return t.skip('Task Passport 0.7 package input unavailable');
  const {api,page,first,second,make}=scene();
  const other=make('PAGE','Вторая страница'), section=make('SECTION','На проверку');
  const screen=make('FRAME','Экран выписки');
  section.appendChild(screen);other.appendChild(section);other.selection=[];api.root={children:[page,other]};
  const invoke=bridge(createTaskPassportBridge,api,'task-passport',scripts);
  const capture=(link=null)=>invoke(passportV07Wire,'capture',{originalRevision:PASSPORT_V07_REVISION,link});
  const linked={fileKey:'test',nodeId:other.id};
  const selected=await capture(linked);
  assert.deepEqual(selected.result.flow.flowIds,[first.id,second.id]);
  assert.equal(selected.result.flow.source,'selection');
  page.selection=[];
  const byLink=await capture(linked);
  assert.equal(byLink.result?.flow.source,'link',byLink.error);
  assert.deepEqual(byLink.result.flow.flowIds,[other.id]);
  assert.equal(byLink.result.scope.pageId,other.id);
  const draft={status:'draft',passport:{flowIds:[other.id],title:'Выписка',subtitle:'Вторая страница',status:'Черновик',
    sections:[{name:'Задача',rows:[{label:'Цель бизнеса',source:'none',value:'Из брифа — выписка для бухгалтера.'}]},
      {name:'Флоу',rows:[{label:'Целевое действие',source:'missing',value:'Какое действие завершает флоу?'}]}]}};
  const saved=await invoke(passportV07Wire,'save',{captureId:byLink.result.captureId,result:draft});
  assert.ok(saved.result?.frameId,saved.error);
  assert.equal(byType(other,'task-passport')[0]?.id,saved.result.frameId);
  assert.equal(api.currentPage,page,'reading or saving does not change the active page');
  const named=await capture();
  assert.equal(named.result?.flow.source,'section-name',named.error);
  assert.deepEqual(named.result.flow.flowIds,[section.id]);
  page.appendChild(make('SECTION','На проверку'));
  assert.deepEqual((await capture()).result,{scopeIssue:'TASK_PASSPORT_SCOPE_AMBIGUOUS',scopePages:['Вторая страница','Тест']});
  assert.equal((await capture({...linked,fileKey:'another'})).result.scopeIssue,'TASK_PASSPORT_LINK_OTHER_FILE');

  api.currentPage=other;other.selection=[screen];
  const review=bridge(createTextReviewerBridge,api,'text-reviewer',scripts);
  const legacy=(await review(reviewLegacyWire,'inspect',{platform:'ab'})).result;
  const picked=(await review(reviewWire,'inspect',{platform:'ab',scopeId:legacy.scopeId})).result;
  assert.deepEqual(picked.missing,['Целевое действие']);
  const root=byType(other,'task-passport')[0];
  const target=root.findAll(node=>node.type==='TEXT'&&node.characters==='Какое действие завершает флоу?')[0];
  const written=await review(reviewWire,'clarify-passport',{platform:'ab',scopeId:picked.scopeId,
    revision:picked.passportRevision,fields:{action:'Скачать выписку'}});
  assert.ok(written.result?.saved,written.error);
  assert.equal(target.characters,'Скачать выписку');
  assert.equal(root.findAll(node=>node.type==='TEXT'&&node.characters==='Скачать выписку').length,1);
  assert.equal(written.result.context.missing,undefined);
});

test('Passport 0.7 accepts the producer fixture with sparse sections and no duplicated native links', t=>{
  const fixturePath=process.env.APOLLO_PASSPORT_V07_WIRE_FIXTURE;
  if (!fixturePath) return t.skip('Passport 0.7 producer fixture unavailable');
  const fixture=JSON.parse(require('node:fs').readFileSync(fixturePath,'utf8'));
  assert.deepEqual(originalProfile(fixture.status,passportV07Wire),profile(passportV07Wire));
  const draft=originalPassportView(fixture.run.result,fixture.request.capture,passportV07Wire);
  assert.equal(draft?.status,'draft');
  assert.deepEqual(draft.sections.map(section=>section.title),fixture.run.result.passport.sections.map(section=>section.name));
  assert.ok(fixture.request.capture.edges.length>fixture.run.result.links.length);
});

test('both clients send the pinned producer request and preserve each native payload',async()=>{
  const fixturePath=process.env.APOLLO_EDITORIAL_WIRE_FIXTURE;
  if (!fixturePath) return;
  const fixture=JSON.parse(require('node:fs').readFileSync(fixturePath,'utf8'));
  const runId='run_81566461-e5b6-41c1-a499-e40a54186d57';
  const passportFixture=fixture.passport.request, passportResult={...fixture.passport.modelReply,csv:'"Раздел","Информация"\r\n"Паспорт","Флоу"'};
  assert.equal(originalPassportView(passportResult,passportFixture.capture).status,'draft');
  const wrong=structuredClone(passportResult);
  wrong.links[1].status='confirmed';
  assert.equal(originalPassportView(wrong,passportFixture.capture),null);
  let passport;
  let submitted, saved;
  passport=createTaskPassportClient({endpoint:'http://fixture',send(message){
    let result;
    if (message.operation==='capabilities') result={originalsRevision:ORIGINALS_REVISION};
    if (message.operation==='capture') result={captureId:'capture',snapshot:{name:'На проверку',screens:passportFixture.capture.screens},
      flow:passportFixture.capture,screenshots:passportFixture.images};
    if (message.operation==='save') {
      assert.equal(message.schemaVersion,passportWire);
      saved=message.payload.result.passport;result={frameId:'1:1'};
    }
    passport.accept({type:'task-passport-reply',requestId:message.requestId,result});
  },async request(url,options){
    if (url.endsWith('/status')) return Response.json({schemaVersions:[passportLegacyWire,passportWire],originals:[profile(passportWire)]});
    submitted=JSON.parse(options.body);
    return Response.json({schemaVersion:passportWire,skillVersion:'0.6.0',id:runId,status:'completed',result:passportResult});
  }});
  passport.selection({pageId:'0:1',id:'10:1',name:'На проверку',valid:true,rootIds:['10:1']});
  passport.editField('goal',passportFixture.brief);
  await passport.start();
  const {brief,...request}=submitted, {brief:originalBrief,...expected}=passportFixture;
  assert.deepEqual(request,expected);
  assert.ok(brief.includes(originalBrief));
  assert.equal(passport.getState().result.status,'draft');
  assert.equal(passport.getState().originalFlow.edges[1].status,'unknown');
  await passport.save();
  assert.deepEqual(saved,passportResult.passport);

  const reviewerFixture=fixture.reviewer.request, review=fixture.reviewer.modelReply;
  const csv='stand-in checked against the pinned native exporter';
  let reviewer, chosen=false, reviewRequest=null, stopped=false, extraRead=false, receivedRows;
  const screenId=reviewerFixture.capture.screens[0].id;
  const rows=[{screenId,status:'available',texts:[{t:'Кнопка',size:16,layer:'Label',x:10,y:12}]}];
  reviewer=createTextReviewerClient({endpoint:'http://fixture',send(message){
    let result;
    if (message.operation==='inspect') result=message.schemaVersion===reviewLegacyWire ?
      {status:'ambiguous',scopeId:'legacy',originalsRevision:ORIGINALS_REVISION} :
      {status:'ambiguous',scopeId:'original',passportCandidates:[{id:'12:1',name:'Первый'},{id:'12:2',name:'Второй'}]};
    if (message.operation==='choose-passport') {
      assert.deepEqual([message.schemaVersion,message.payload.scopeId,message.payload.passportId],[reviewWire,'original','12:1']);
      chosen=true;result={status:'ready',scopeId:'chosen',passportRevision:'scope-revision'};
    }
    if (message.operation==='capture') {
      assert.equal(message.payload.scopeId,'chosen');
      result={status:'ready',captureId:'capture',data:{flow:reviewerFixture.capture,screenshots:reviewerFixture.images,
        scope:{revision:'exact-capture'}}};
    }
    if (message.operation==='read-texts') {
      assert.deepEqual(message.payload,{captureId:'capture',revision:'exact-capture',screenIds:[screenId]});
      result=rows;
    }
    if (message.operation==='accept-original') {
      assert.equal(message.schemaVersion,reviewWire);
      assert.deepEqual(message.payload.review,review);
      result={view:{review,order:review.screens,transitions:[]},csv};
    }
    reviewer.accept({type:'text-reviewer-reply',requestId:message.requestId,result});
  },async request(url,options){
    if (url.endsWith('/status')) return Response.json({schemaVersion:reviewStatusWire,schemaVersions:[reviewLegacyWire,reviewWire],
      available:true,originals:[profile(reviewWire)],...(extraRead ? {nativeReadVersion:readVersion} : {})});
    assert.ok(chosen);
    const body=JSON.parse(options.body);
    const base={schemaVersion:reviewWire,skillVersion:'0.5.0',id:runId};
    if (url.endsWith('/runs')) {
      reviewRequest=body;
      assert.equal(options.headers[readHeader],extraRead ? readVersion : undefined);
      if (extraRead) return Response.json({...base,status:'analyzing',nativeReadVersion:readVersion,
        nativeRead:{id:'read_review',kind:'reviewer-texts',screenIds:[screenId]}});
    } else {
      assert.equal(url,'http://fixture/runs/'+runId);
      assert.equal(options.method,'POST');
      receivedRows=body;
    }
    return Response.json({...base,status:'completed',
      result:stopped?{status:'stopped',review:null,csv:null,questions:['Какой паспорт относится к флоу?']} :
        {status:'reviewed',review,csv,editorDecision:{status:'pending'}}});
  }});
  reviewer.shown(true);
  while(reviewer.getState().checking) await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reviewRequest,null);
  assert.equal(reviewer.getState().context.status,'ambiguous');
  await reviewer.choosePassport('12:1');
  await reviewer.start();
  assert.deepEqual(reviewRequest,reviewerFixture);
  assert.deepEqual(reviewer.getState().originalResult.review,review);
  extraRead=true;
  await reviewer.start();
  assert.deepEqual(receivedRows,{id:'read_review',kind:'reviewer-texts',results:rows});
  assert.deepEqual(reviewer.getState().originalResult.review,review);
  extraRead=false;
  stopped=true;
  await reviewer.start();
  assert.deepEqual(reviewer.getState().originalStop,['Какой паспорт относится к флоу?']);
  assert.equal(reviewer.getState().originalResult,null);
});

test('Reviewer keeps a section named Passport as the flow and can repeat a saved review',async()=>{
  const configured=configuredOriginals();
  if (!configured) return;
  const {originals}=configured;
  const {api,page,first,second,make}=scene();
  const section=make('SECTION','Паспорт задачи');
  page.appendChild(section);section.appendChild(first);section.appendChild(second);
  const passport=make('FRAME','Паспорт задачи — Паспорт задачи');
  passport.setSharedPluginData(namespace,'type','task-passport');
  passport.setSharedPluginData(namespace,'flow',section.id);
  page.appendChild(passport);
  const otherPassport=make('FRAME','Паспорт задачи — Другой флоу');
  page.appendChild(otherPassport);
  const unrelated=make('FRAME','Вне флоу');
  page.appendChild(unrelated);
  const summary=make('FRAME','Ревью текстов — Паспорт задачи');
  summary.setSharedPluginData(namespace,'type','text-review-summary');
  summary.setSharedPluginData(namespace,'screens',[first.id,second.id].join(','));
  summary.setSharedPluginData(namespace,'state',JSON.stringify({run:1}));
  page.appendChild(summary);

  for(const [selection,chosenPassport] of [
    [[section],passport],[[section,passport],passport],[[section,otherPassport],otherPassport],
  ]) {
    page.selection=selection;
    const binding={page,fileKey:api.fileKey,selection};
    const collected=await collectOriginalReview(api,binding,originals.reviewCollect);
    assert.equal(collected.original.section.id,section.id);
    assert.equal(collected.original.section.name,section.name);
    assert.deepEqual(collected.roots.map(node=>node.id),[section.id]);
    assert.deepEqual(collected.nodes.map(node=>node.id),[first.id,second.id]);
    assert.equal(collected.original.passport.id,chosenPassport.id);
    assert.equal(collected.original.previous.frameId,summary.id);
    assert(!collected.original.passportCandidates.some(node=>node.id===section.id));
    const call=bridge(createTextReviewerBridge,api,'text-reviewer',{originals});
    const {result:initial}=await call(reviewStatusWire,'inspect',{platform:'ab'});
    const {result:current}=await call(reviewWire,'inspect',{platform:'ab',scopeId:initial.scopeId});
    assert.ok(['ready','incomplete'].includes(current.status));
    assert.equal(current.screens,2);
    assert.equal(current.previous,true);
    const {result:captured}=await call(reviewWire,'capture',{platform:'ab',scopeId:current.scopeId});
    assert.equal(captured.status,'ready');
    assert.deepEqual(captured.data.scope.screenIds,[first.id,second.id]);
    assert.equal(captured.data.flow.previous.frameId,summary.id);
  }
});

test('configured originals preserve unknown transitions, real screen IDs and original CSV and staged frames',async()=>{
  const exports=configuredOriginals();
  if (!exports) return;
  const native=exports.originals;
  const {api,page,first,second,make}=scene();
  const missing=make('FRAME','Вне выбранной области');
  const connector=make('CONNECTOR');
  connector.connectorStart={endpointNodeId:first.id};
  connector.connectorEnd={endpointNodeId:second.id};
  page.appendChild(connector);
  first.reactions=[{actions:[{type:'NODE',destinationId:missing.id}]}];
  const capture=await collectOriginalPassport(api,[first,second],native.passportCollect);
  assert.deepEqual(capture.screenIds,[first.id,second.id]);
  assert.ok(capture.original.edges.some(edge=>edge.source==='prototype' && edge.status==='unknown'));
  assert.ok(capture.original.edges.some(edge=>edge.source==='connector' && edge.status==='hypothesis'));
  assert.equal(JSON.stringify(capture.original).includes(missing.name),false);
  const makePassport=label=>{
    const sheet=make('FRAME','Паспорт задачи '+label);
    const content=make('TEXT');content.characters=label;sheet.appendChild(content);page.appendChild(sheet);
    sheet.setSharedPluginData(namespace,'type','task-passport');
    return sheet;
  };
  const oldPassport=makePassport('A'), selectedPassport=makePassport('Б');
  const binding={page,fileKey:api.fileKey,selection:[second,first]};
  const initial=await collectOriginalReview(api,binding,native.reviewCollect);
  assert.equal(initial.original.passportAmbiguous,true);
  assert.deepEqual(initial.original.passportCandidates.map(node=>node.id),[oldPassport.id,selectedPassport.id]);
  const chosen=await collectOriginalReview(api,binding,native.reviewCollect,selectedPassport);
  assert.equal(chosen.original.passport.id,selectedPassport.id);
  assert.equal(chosen.original.orderMethod,'explicit-links');
  assert.ok(chosen.original.edges.every(edge=>edge.source!=='prototype'));
  const review=reviewFor(chosen.original.screens);
  native.validateReview(review);
  const csv=native.reviewCsv(review);
  assert.match(csv,/"Тип записи","ID экрана","Имя экрана"/);
  assert.ok(csv.includes('"\'=Сценарий ""перевода"""'));
  assert.ok(csv.includes('"Требование паспорта","'+first.id+'","Экран 1"'));
  assert.ok(csv.includes('"Условие\nкомиссии"'));
  assert.ok(csv.includes('"Наблюдение по флоу без экрана","",""'));

  const invalid=structuredClone(review);
  invalid.screens.reverse();
  assert.throws(()=>native.validateReview(invalid),/порядок экранов/);
  await assert.rejects(renderOriginalReview(api,chosen,invalid,native.reviewRender,quiet),/WRITE_FAILED/);
  assert.equal(byType(page,'text-review-summary').length,0);
  const saved=await renderOriginalReview(api,chosen,review,native.reviewRender,quiet);
  const [summary]=byType(page,'text-review-summary'), originalChildren=summary.children.slice();
  assert.equal(saved.frameId,summary.id);
  const cards=byType(summary,'text-review-screen');
  assert.equal(cards.length,2);
  assert.deepEqual(byType(page,'text-review-screen'),[]);
  assert.equal(summary.layoutMode,'VERTICAL');
  assert.equal(summary.primaryAxisSizingMode,'AUTO');
  assert.ok(summary.itemSpacing>0);
  assert.deepEqual(summary.children.slice(-2),cards);
  for(const card of cards) {
    assert.equal(card.layoutPositioning,'AUTO');
    assert.ok(card.width<=summary.width-summary.paddingLeft-summary.paddingRight);
  }
  assert.ok(cards[1].findAll(node=>node.type==='TEXT').some(node=>node.characters==='не проверен'));
  cards[0].y=40;
  cards[0].resize(260,1);
  cards[0].primaryAxisSizingMode='FIXED';
  const next=Object.assign({},review,{run:2,state:{run:20,apolloReviewV3:{run:2}}});
  await assert.rejects(renderOriginalReview(api,chosen,next,native.reviewRender,()=>{throw Error('stale');}),/stale/);
  assert.deepEqual(summary.children,originalChildren);
  assert.deepEqual(byType(summary,'text-review-screen'),cards);
  assert.equal(cards[0].y,40);
  assert.equal(cards[0].height,1);
  assert.equal(summary.getSharedPluginData(namespace,'state'),'{"run":1}');

  const detached=make('SECTION','Вынесенные рекомендации');
  page.appendChild(detached);
  detached.appendChild(cards[1]);detached.appendChild(cards[0]);
  const summaryBody=summary.children.slice();
  const otherReview=make('FRAME','Ревью текстов — другой флоу');
  otherReview.setSharedPluginData(namespace,'type','text-review-summary');
  otherReview.setSharedPluginData(namespace,'screens',first.id);
  page.appendChild(otherReview);
  const otherCard=make('FRAME','Рекомендации — другой флоу');
  otherCard.setSharedPluginData(namespace,'type','text-review-screen');
  otherCard.setSharedPluginData(namespace,'screen',first.id);
  otherReview.appendChild(otherCard);

  const append=summary.appendChild;
  summary.appendChild=function(child) {
    if(child===cards[1])throw Error('attach failure');
    return append.call(this,child);
  };
  try {
    await assert.rejects(renderOriginalReview(api,chosen,next,native.reviewRender,quiet),/attach failure/);
  } finally { summary.appendChild=append; }
  assert.deepEqual(summary.children,summaryBody);
  assert.deepEqual(detached.children,[cards[1],cards[0]]);
  assert.equal(cards[0].y,40);
  assert.equal(cards[0].height,1);
  assert.equal(summary.getSharedPluginData(namespace,'state'),'{"run":1}');

  assert.deepEqual(await renderOriginalReview(api,chosen,next,native.reviewRender,quiet),saved);
  assert.deepEqual(byType(summary,'text-review-screen'),cards);
  assert.deepEqual(detached.children,[]);
  assert.deepEqual(otherReview.children,[otherCard]);
  assert.deepEqual(JSON.parse(summary.getSharedPluginData(namespace,'state')),next.state);
  assert.equal(cards[0].width,560);
  assert.equal(cards[0].primaryAxisSizingMode,'AUTO');
  assert.equal(cards[0].layoutPositioning,'AUTO');

  const passportPort=bridge(createTaskPassportBridge,api,'task-passport',exports);
  const passportCapture=(await passportPort(passportWire,'capture',{scope:{pageId:page.id,rootIds:[first.id,second.id]}})).result;
  assert.deepEqual(passportCapture.scope.screenIds,[first.id,second.id]);
  assert.deepEqual(passportCapture.screenshots.map(({screenId})=>screenId),[first.id,second.id]);
  page.selection=[second];
  const passportSaved=await passportPort(passportWire,'save',{captureId:passportCapture.captureId,
    result:passportDraft(passportCapture)});
  assert.ok(passportSaved.result?.frameId,passportSaved.error);
  page.selection=[first,second];
  const reviewerPort=bridge(createTextReviewerBridge,api,'text-reviewer',exports);
  const v2inspect=(await reviewerPort(reviewLegacyWire,'inspect',{platform:'ab'})).result;
  const inspection=(await reviewerPort(reviewWire,'inspect',{platform:'ab',scopeId:v2inspect.scopeId})).result;
  // The exact original resolves a single bound passport. Other candidates are only shown on ambiguity.
  assert.equal(inspection.status,'incomplete');
  const v3capture=(await reviewerPort(reviewWire,'capture',{platform:'ab',scopeId:inspection.scopeId,
    passportRevision:inspection.passportRevision})).result;
  assert.equal(v3capture.status,'ready');
  const readTexts=(screenIds)=>reviewerPort(reviewWire,'read-texts',{captureId:v3capture.captureId,
    revision:v3capture.data.scope.revision,screenIds});
  const supplemental=(await readTexts([first.id])).result;
  assert.equal(supplemental?.[0]?.status,'available');
  assert.equal(supplemental[0].screenId,first.id);
  assert.equal((await readTexts(['99:99'])).error,'TEXT_REVIEWER_STALE');
  const outOfDate=await reviewerPort(reviewWire,'accept-original',{captureId:v3capture.captureId,review});
  assert.equal(outOfDate.error,'TEXT_REVIEWER_RESPONSE_INVALID');
  const current=Object.assign({},review,{run:3,state:{run:3}});
  const accepted=await reviewerPort(reviewWire,'accept-original',{captureId:v3capture.captureId,review:current});
  assert.equal(accepted.result.csv,native.reviewCsv(current));
  assert.deepEqual(accepted.result.view.transitions,[]);
  page.selection=[];
  const write=await reviewerPort(reviewWire,'save',{captureId:v3capture.captureId,platform:'ab'});
  assert.deepEqual(write.result,saved);
  const repeated=await reviewerPort(reviewWire,'save',{captureId:v3capture.captureId,platform:'ab'});
  assert.deepEqual(repeated.result,saved);
  assert.equal(summary.getSharedPluginData(namespace,'state'),'{"run":3}');
});

test('original passport save wraps the staged header and keeps a short status compact',async()=>{
  const originals=configuredOriginals();
  if (!originals) return;
  const {api,page,first}=scene();
  const padding=node=>(node.paddingLeft??0)+(node.paddingRight??0)+2*(node.strokeWeight??0);
  for (const key of ['createFrame','createText']) {
    const create=api[key];
    api[key]=()=>{
      const node=create();
      let fixedWidth=node.width,sizing;
      const horizontalMode=()=>node.layoutMode==='HORIZONTAL'?node.primaryAxisSizingMode:node.counterAxisSizingMode;
      Object.defineProperties(node,{
        layoutSizingHorizontal:{get(){return sizing??(horizontalMode()==='AUTO'?'HUG':'FIXED');},set(value){
          if (value==='FILL') assert.ok(['HORIZONTAL','VERTICAL'].includes(node.parent?.layoutMode),'attach before setting FILL');
          sizing=value;
        }},
        width:{get(){
          if (sizing==='FILL') return node.parent.width-padding(node.parent);
          if (node.type==='TEXT' && node.textAutoResize!=='HEIGHT') return node.characters.length*node.fontSize/2;
          if (node.layoutMode==='HORIZONTAL' && node.primaryAxisSizingMode==='AUTO')
            return node.children.reduce((width,child)=>width+child.width,padding(node));
          if (node.layoutMode==='VERTICAL' && node.counterAxisSizingMode==='AUTO')
            return Math.max(0,...node.children.map(child=>child.width))+padding(node);
          return fixedWidth;
        },set(value){fixedWidth=value;}},
      });
      return node;
    };
  }
  const call=bridge(createTaskPassportBridge,api,'task-passport',originals);
  const {result:capture}=await call(passportWire,'capture',{scope:{pageId:page.id,rootIds:[first.id]}});
  const draft=passportDraft(capture);
  draft.passport.title='Длинный заголовок паспорта для нескольких экранов редизайна';
  draft.passport.subtitle='Описание выбранной области и её названия с переносом '.repeat(3).trim();
  draft.passport.status='Черновик. Дизайнер проверяет условия переходов и дополняет паспорт. '.repeat(3).trim();
  async function saveAndRead() {
    const reply=await call(passportWire,'save',{captureId:capture.captureId,result:draft});
    assert.equal(reply.error,undefined);
    const frame=await api.getNodeByIdAsync(reply.result.frameId);
    const [body]=frame.children;
    const [head]=body.children;
    const [row,subtitle,status]=head.children;
    const [title]=row.children;
    const [badge]=status.children;
    assert.deepEqual([title.characters,subtitle.characters,badge.characters],
      [draft.passport.title,draft.passport.subtitle,draft.passport.status]);
    assert.equal(body.children[1].children[0].characters,draft.passport.sections[0].name);
    assert.equal(head.width,678);
    for (const text of [title,subtitle]) {
      assert.equal(text.width,head.width);
      assert.equal(text.textAutoResize,'HEIGHT');
    }
    return {frame,head,status,badge};
  }
  const long=await saveAndRead();
  assert.equal(long.status.width,long.head.width);
  assert.equal(long.badge.width,long.head.width-16);
  assert.equal(long.badge.textAutoResize,'HEIGHT');

  draft.passport.status='Черновик';
  const short=await saveAndRead();
  assert.equal(short.frame.id,long.frame.id);
  assert.equal(short.status.layoutSizingHorizontal,'HUG');
  assert.equal(short.status.width,short.badge.width+16);
  assert.ok(short.status.width<short.head.width);
});

async function guardedBridge(exports,kind) {
  const view=scene();
  const passport=kind==='task-passport', wire=passport ? passportWire : reviewWire;
  const call=bridge(passport ? createTaskPassportBridge : createTextReviewerBridge,view.api,kind,exports);
  let args;
  if (passport) {
    args={scope:{pageId:view.page.id,rootIds:[view.first.id,view.second.id]}};
  } else {
    const inspected=(await call(reviewLegacyWire,'inspect',{platform:'ab'})).result;
    const original=(await call(wire,'inspect',{platform:'ab',scopeId:inspected.scopeId})).result;
    args={platform:'ab',scopeId:original.scopeId};
  }
  return Object.assign(view,{call,wire,passport,args,
    capture:()=>call(wire,'capture',args),
    stale:passport?'TASK_PASSPORT_STALE':'TEXT_REVIEWER_STALE'});
}

for (const kind of ['task-passport','text-reviewer']) {
  test(kind+' v3 rejects replaced pages and documents and changed content during awaited PNG',async()=>{
    const originals=configuredOriginals();
    if (!originals) return;
    for (const mutate of [
      f=>{f.api.currentPage=f.make('PAGE','Другая страница');},
      f=>{f.api.fileKey='different-document';},
      f=>{f.first.name='Экран изменён во время экспорта';},
    ]) {
      const f=await guardedBridge(originals,kind);
      let started, release;
      const begin=new Promise(resolve=>{started=resolve;});
      f.first.exportAsync=()=>{started();return new Promise(resolve=>{release=resolve;});};
      const pending=f.capture();
      await begin;
      mutate(f);
      release(Uint8Array.of(1));
      assert.equal((await pending).error,f.stale);
      assert.equal(f.page.children.length,2);
    }
  });

  test(kind+' v3 discards cancelled and superseded captures and leaves source changes unsaved',async()=>{
    const originals=configuredOriginals();
    if (!originals) return;
    for (const action of ['cancel','supersede']) {
      const f=await guardedBridge(originals,kind);
      let started, release;
      const begin=new Promise(resolve=>{started=resolve;});
      f.first.exportAsync=()=>{started();return new Promise(resolve=>{release=resolve;});};
      const pending=f.capture();
      await begin;
      f.first.exportAsync=async()=>Uint8Array.of(1,2,3);
      if (action==='cancel') {
        f.call.notify(f.wire,'cancel',f.passport ? 'cancel-request' : pending.requestId,
          f.passport ? {captureId:pending.requestId} : null);
      }
      const newer=action==='supersede' ? f.capture() : null;
      release(Uint8Array.of(1));
      assert.equal((await pending).error,f.stale);
      if (newer) assert.ok((await newer).result?.captureId);
    }
    const f=await guardedBridge(originals,kind);
    const {result:capture}=await f.capture();
    assert.ok(capture?.captureId);
    const payload={captureId:capture.captureId};
    if (f.passport) {
      payload.result=passportDraft(capture);
    } else {
      payload.platform='ab';
      const accepted=await f.call(f.wire,'accept-original',{captureId:capture.captureId,
        review:reviewFor(capture.data.flow.screens)});
      assert.ok(accepted.result?.csv);
    }
    f.first.name='Экран изменён перед сохранением';
    assert.equal((await f.call(f.wire,'save',payload)).error,f.stale);
    assert.equal(f.page.children.length,2);
  });
}
