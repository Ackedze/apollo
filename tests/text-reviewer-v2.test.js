const test=require('node:test'), assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const p=require('../src/skills/text-reviewer/protocol');
const {captureReview,createTextReviewerBridge}=require('../src/skills/text-reviewer/native');
const {createTextReviewerClient}=require('../src/skills/text-reviewer/client');
const {captureFlow,createTaskPassportBridge}=require('../src/skills/task-passport/native');
const {WIRE_V2:passportWire,EDITORIAL_FIELDS}=require('../src/skills/task-passport/protocol');

const {WIRE,WIRE_V2,NS}=p;
const day='2026-12-01T12:00:00Z', release='b'.repeat(64), revision='e'.repeat(64);
const runId='run_a33681d8-e5b6-41c1-a499-e40a54186d57';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const reason=kind=>({kind,message:'Проверьте опору.'});
const pending={status:'pending'};
const gates=status=>Object.fromEntries(Object.keys(p.GATE_LABELS).map(key=>[key,{status,reasons:status==='passed'?[]:[reason(key==='passport'?'passport_missing':'ux_writer_unknown')]}]));
const stats={given:0,asRecommended:0,ownWay:0,dropped:0};
const legacyRow={run:1,date:day,verdict:'fast-track',model:'legacy',version:'0.2.0'};
const legacy={version:1,run:1,open:[],runs:[legacyRow],stats};

function results(screens,history=null,status='classic'){
  const run=(history?.run||0)+1;
  const reviewed=status==='fast_track_candidate';
  const readiness={status:'text_only',basis:reviewed?'complete':'partial'};
  const recommendation={status,reasons:reviewed?[]:[reason('ux_writer_unknown')]};
  const row={kind:'reviewed',run,date:day,model:'fixture',version:'0.2.1',reviewRevision:revision,readiness,recommendation,editorDecision:pending};
  const kept=(history?.runs||[]).slice(-9).map(value=>history.version===1?{kind:'legacy',value,editorDecision:{status:'legacy_unconfirmed'}}:value);
  return {schemaVersion:WIRE_V2,name:'Платёж',run,date:day,version:'0.2.1',model:'fixture',releaseId:release,inputHash:revision,
    screens:screens.map(({id,name})=>({id,name})),
    gaps:[],hub:null,comparison:null,coverage:[],findings:[],toFastTrack:[],counts:{red:0,yellow:0,nonText:0},
    readiness,recommendation,gates:gates(reviewed?'passed':'unknown'),editorDecision:pending,reviewRevision:revision,
    history:{version:2,run,open:[],runs:[...kept,row],stats}};
}
function stoppedResult() {
  return {schemaVersion:WIRE_V2,name:'Платёж',readiness:{status:'unknown',basis:'none'},
    recommendation:{status:'stopped',reasons:[reason('brief_insufficient')]},gates:gates('blocked'),
    editorDecision:pending,findings:[],history:null,hub:null};
}

function scene({figmaSizing=false}={}) {
  let serial=0, image=1;
  const nodes=new Map();
  function node(type,name){
    const data=new Map();
    const layer={type,name,visible:true,opacity:1,removed:false,children:[],id:String(++serial),
      absoluteBoundingBox:{x:0,y:0,width:400,height:700},width:400,height:700,
      get absoluteTransform(){return [[1,0,this.absoluteBoundingBox.x],[0,1,this.absoluteBoundingBox.y]];},
      findAll(predicate){const found=[];function visit(n){if(predicate(n))found.push(n);for(const child of n.children||[])visit(child);}for(const child of this.children)visit(child);return found;},
      setSharedPluginData(ns,key,value){data.set(ns+':'+key,value);},
      getSharedPluginData(ns,key){return data.get(ns+':'+key)||'';},
      setPluginData(key,value){data.set(key,value);},
      getPluginData(key){return data.get(key)||'';},
      appendChild(child){this.insertChild(this.children.length,child);},
      insertChild(index,child){
        if(child.parent)child.parent.children.splice(child.parent.children.indexOf(child),1);
        this.children.splice(index,0,child);child.parent=this;
      },
      remove(){if(this.parent)this.parent.children.splice(this.parent.children.indexOf(this),1);this.parent=null;this.removed=true;},
      resize(width,height){
        this.width=width;
        if(figmaSizing && height!==undefined && height!==this.height){
          this.height=height;this.primaryAxisSizingMode='FIXED';
        }
      },
      async exportAsync(){return Uint8Array.of(image);},
    };
    if(figmaSizing){
      let fixedHeight=type==='TEXT'?16:700;
      Object.defineProperties(layer,{
        height:{
          get(){
            if(layer.layoutMode!=='VERTICAL'||layer.primaryAxisSizingMode!=='AUTO')return fixedHeight;
            const content=layer.children.reduce((total,child)=>total+child.height,0);
            return Math.max(18,content+Math.max(0,layer.children.length-1)*(layer.itemSpacing||0)+
              (layer.paddingTop||0)+(layer.paddingBottom||0));
          },
          set(value){fixedHeight=value;},
        },
        layoutSizingVertical:{
          get(){return layer.primaryAxisSizingMode==='AUTO'?'HUG':'FIXED';},
          set(mode){
            if(mode==='HUG'&&layer.failHugOnce){layer.failHugOnce=false;throw Error('synthetic Figma sizing failure');}
            layer.primaryAxisSizingMode=mode==='HUG'?'AUTO':'FIXED';
          },
        },
      });
    }
    nodes.set(layer.id,layer);return layer;
  }
  const page=node('PAGE','Контекст');
  const first=node('FRAME','Сумма'),second=node('FRAME','Готово');
  second.absoluteBoundingBox.x=500;
  first.reactions=[{actions:[{type:'NODE',destinationId:second.id}]}];
  const text=Object.assign(node('TEXT','Label'),{characters:'До\u00a0оплаты\u202f3 ₽'});
  const done=Object.assign(node('TEXT','Label'),{characters:'Платёж прошёл'});
  first.appendChild(text);second.appendChild(done);
  page.appendChild(first);page.appendChild(second);page.selection=[second,first];
  const api={fileKey:'fixtureEditorial',currentPage:page,loadFontAsync:async()=>{},
    createFrame(){const n=node('FRAME','');page.appendChild(n);return n;},
    createText(){const n=node('TEXT','');page.appendChild(n);return n;},
    base64Encode(bytes){return Buffer.from(bytes).toString('base64');},
  };
  return {api,page,first,second,text,done,nodes,setImage(value){image=value;}};
}
function rpc(make,api,type) {
  let serial=0;
  const calls=new Map();
  const bridge=make({api,hash,post(message){const reply=calls.get(message.requestId);calls.delete(message.requestId);reply(message);}});
  return (operation,payload,schemaVersion=WIRE_V2)=>new Promise(resolve=>{
    const requestId='reviewer-fixture-'+(++serial);
    calls.set(requestId,resolve);
    assert.equal(bridge.accept({type,schemaVersion,operation,payload,requestId}),true);
  });
}
async function passport(scene){
  const call=rpc(createTaskPassportBridge,scene.api,'task-passport-request');
  const {result:captured}=await call('capture',null,passportWire);
  const fields=Object.fromEntries(Object.keys(EDITORIAL_FIELDS).map(key=>[key,'grounded']));
  const result={status:'draft',sections:[{title:'Паспорт',rows:Object.values(EDITORIAL_FIELDS).map(label=>({
    label,items:[{value:'Доработка платежей',quote:'Доработка платежей',source:'brief',screen:null}],
  }))}],editorialContext:{readiness:'sufficient',fields,links:[
    {from:'s1',to:'s2',signal:'prototype',confidence:'high',confirmation:'observed'},
  ]}};
  const save=await call('save',{captureId:captured.captureId,result},passportWire);
  assert.equal(save.error,undefined);
  return scene.nodes.get(save.result.frameId);
}

test('v2 proves exact raw text and current native Passport evidence across selection order',async()=>{
  const f=scene(), frame=await passport(f);
  const result=captureReview(f.api,WIRE_V2,'ab',hash);
  const rows=[[f.first.id,f.text.id,'До\u00a0оплаты\u202f3 ₽'],[f.second.id,f.done.id,'Платёж прошёл']];
  assert.deepEqual(result.data.scope,{fileKey:'fixtureEditorial',pageId:f.page.id,screenIds:[f.first.id,f.second.id],
    scopeRevision:hash(['ab',[f.first.id,f.second.id],rows])});
  assert.equal(result.data.screens[0].texts[0].text,f.text.characters);
  assert.equal(captureReview(f.api).data.screens[0].texts[0].text,'До оплаты 3 ₽');
  assert.deepEqual(result.data.passportEvidence.links,[
    {from:f.first.id,to:f.second.id,signal:'prototype',confidence:'high',confirmation:'observed'},
  ]);
  f.page.selection.reverse();
  assert.deepEqual(captureReview(f.api,WIRE_V2,'ab',hash).data.scope,result.data.scope);
  f.text.characters='До оплаты\u202f3 ₽';
  const changed=captureReview(f.api,WIRE_V2,'ab',hash);
  assert.notEqual(changed.data.scope.scopeRevision,result.data.scope.scopeRevision);
  const spanish=frame.children[0].children.find(n=>n.name==='Паспорт').children.find(n=>n.getSharedPluginData(NS,'review-field')==='goal');
  spanish.characters='Ручное изменение формулировки';
  assert.equal(captureReview(f.api,WIRE_V2,'ab',hash).data.passportEvidence,null);
});

test('Passport and Reviewer capture 25 screens, and Reviewer saves results',async()=>{
  const f=scene(), passportFrame=await passport(f);
  const screens=[f.first,f.second];
  for(let i=3;i<=25;i++){
    const frame=f.api.createFrame();
    frame.name='Экран '+i;
    frame.absoluteBoundingBox.x=i*500;
    const layer=f.api.createText();
    layer.characters='Текст экрана '+i;
    frame.appendChild(layer);
    screens.push(frame);
  }
  f.page.selection=screens;
  const capturedPassport = captureFlow(f.api).snapshot.screens;
  assert.deepEqual(capturedPassport.map(screen=>screen.id),Array.from({length:25},(_,index)=>'s'+(index+1)));
  assert.deepEqual(capturedPassport.at(-1).texts,['Текст экрана 25']);
  f.page.selection=[passportFrame,...screens];

  const call=rpc(createTextReviewerBridge,f.api,'text-reviewer-request');
  const captured=await call('capture',{platform:'ab'});
  assert.equal(captured.error,undefined);
  const {captureId,data}=captured.result;
  assert.equal(data.scope.screenIds.length,25);
  assert.equal(data.screens.length,25);
  assert.ok(data.screens.every(screen=>screen.image==='data:image/png;base64,AQ=='));
  const result=results(data.screens);
  assert.equal(p.resultValid(result),true);
  assert.ok((await call('save',{platform:'ab',captureId,result})).result.frameId);
});

test('clarification writes into existing passport fields and migrates only a recognized legacy block',async()=>{
  const f=scene(), frame=await passport(f);
  const review=rpc(createTextReviewerBridge,f.api,'text-reviewer-request');
  const body=frame.children[0], rows=body.children.find(n=>n.name==='Паспорт').children;
  const required=rows.find(n=>n.getSharedPluginData(NS,'review-field')==='required_copy');
  const action=rows.find(n=>n.getSharedPluginData(NS,'review-field')==='action');
  const goal=rows.find(n=>n.getSharedPluginData(NS,'review-field')==='goal');
  const initialGoal=goal.characters;
  const unrelated=f.api.createText();unrelated.characters='Заметка дизайнера';frame.appendChild(unrelated);
  const block=f.api.createFrame();block.name='Уточнения к ревью';block.setSharedPluginData(NS,'body','review-clarifications');
  const legacy=f.api.createText();
  legacy.characters='Сохранённый срок зачисления';
  legacy.setSharedPluginData(NS,'review-clarification-field','required_copy');
  legacy.setSharedPluginData(NS,'review-clarification-base',hash(['required_copy',false,[[required.characters,false]]]));
  block.appendChild(legacy);frame.appendChild(block);
  const context=(await review('inspect',{platform:'ab'})).result;
  const payload={platform:'ab',scopeId:context.scopeId,revision:context.passportRevision,fields:{action:'Отправить платёж'}};
  f.page.selection=[];
  frame.locked=true;
  assert.equal((await review('clarify-passport',payload)).error,'TEXT_REVIEWER_PASSPORT_WRITE_FAILED');
  frame.locked=false;
  assert.equal((await review('clarify-passport',payload)).result.saved,true);
  assert.equal(action.characters,'Отправить платёж');
  assert.equal(required.characters,'Сохранённый срок зачисления');
  assert.equal(goal.characters,initialGoal);
  assert.equal(block.removed,true);
  assert.deepEqual(frame.children,[body,unrelated]);

  const capture=await review('capture',{platform:'ab',scopeId:context.scopeId});
  assert.equal(capture.error,undefined);
  assert.equal(capture.result.data.passport.find(item=>item.field==='required_copy').id,required.id);
  assert.equal(capture.result.data.passportEvidence.fields.required_copy,'unknown');
  assert.equal(capture.result.data.passportEvidence.fields.goal,'grounded');
  assert.equal(capture.result.data.passportEvidence.readiness,'unknown');
  assert.ok((await review('save',{platform:'ab',captureId:capture.result.captureId,result:results(capture.result.data.screens)})).result.frameId);
  const editedBlock=f.api.createFrame(),editedHeading=f.api.createText();
  editedBlock.name='Уточнения к ревью';editedBlock.setSharedPluginData(NS,'body','review-clarifications');
  editedHeading.characters='Добавленный вручную контекст';
  editedHeading.setSharedPluginData(NS,'review-clarification-label','heading');
  editedBlock.appendChild(editedHeading);frame.appendChild(editedBlock);
  f.page.selection=[f.first,f.second];
  const inspected=(await review('inspect',{platform:'ab'})).result;
  const updated=await review('clarify-passport',{platform:'ab',scopeId:inspected.scopeId,
    revision:inspected.passportRevision,fields:{action:'Подтвердить платёж'}});
  assert.equal(updated.error,undefined);
  assert.equal(action.characters,'Подтвердить платёж');
  assert.equal(editedBlock.removed,false);
  assert.equal(editedHeading.characters,'Добавленный вручную контекст');
  f.text.characters='Изменена надпись на исходном экране';
  assert.equal((await review('capture',{platform:'ab',scopeId:inspected.scopeId})).error,'TEXT_REVIEWER_STALE');
});

test('clarification targets the original nested passport rows and rechecks before writing',async()=>{
  const f=scene(), frame=await passport(f);
  const old=frame.children[0],body=f.api.createFrame(),section=f.api.createFrame();
  body.name='Содержание паспорта';body.setSharedPluginData(NS,'body','apollo-editorial-body-v1');
  frame.appendChild(body);body.appendChild(section);old.remove();
  function row(label,contents){
    const row=f.api.createFrame(),header=f.api.createFrame(),title=f.api.createText(),value=f.api.createText();
    title.characters=label;value.characters=contents;
    section.appendChild(row);row.appendChild(header);header.appendChild(title);row.appendChild(value);
    return value;
  }
  const action=row('Целевое действие','Нужно заполнить');
  const copy=row('Что тексты обязаны донести','Донести старую формулировку');
  const other=row('Цель бизнеса','Сохранить цель');
  const bridge=rpc(createTextReviewerBridge,f.api,'text-reviewer-request');
  const original=(await bridge('inspect',{platform:'ab'})).result;
  const write={platform:'ab',scopeId:original.scopeId,revision:original.passportRevision,
    fields:{action:'Подтвердить',required_copy:'Сообщить дату'}};
  f.page.selection=[f.second];
  f.api.loadFontAsync=async()=>{copy.characters='Ручная правка';};
  assert.equal((await bridge('clarify-passport',write)).error,'TEXT_REVIEWER_STALE');
  assert.equal(action.characters,'Нужно заполнить');
  copy.characters='Донести старую формулировку';
  f.api.loadFontAsync=async()=>{};
  const updated=await bridge('clarify-passport',write);
  assert.equal(updated.error,undefined);
  assert.equal(updated.result.saved,true);
  assert.equal(action.characters,'Подтвердить');
  assert.equal(copy.characters,'Сообщить дату');
  assert.equal(other.characters,'Сохранить цель');
  assert.deepEqual(frame.children,[body]);
});

test('a saved passport clarification survives a Proxy failure before the next review',async()=>{
  const passportRevision='d'.repeat(64), nextRevision='e'.repeat(64);
  const operations=[];
  const context={status:'incomplete',missing:['Что тексты обязаны донести'],passportRevision,scopeId:'original-scope'};
  let client;
  client=createTextReviewerClient({endpoint:'http://fixture',send(message){
    const {operation,requestId,payload}=message;
    operations.push(operation);
    if (operation==='clarify-passport') assert.deepEqual(payload,{platform:'ab',scopeId:context.scopeId,revision:passportRevision,
      fields:{required_copy:'Показать срок зачисления'}});
    const result=operation==='inspect' ? context : {saved:true,context:{status:'ready',passportRevision:nextRevision}};
    client.accept({type:'text-reviewer-reply',requestId,result});
  },request:async()=>{
    operations.push('proxy');
    throw new TypeError('offline');
  }});
  client.shown(true);
  await new Promise(setImmediate);
  await client.start({required_copy:'Показать срок зачисления'});
  assert.deepEqual(operations,['inspect','clarify-passport','proxy']);
  assert.equal(client.getState().passportSaved,true);
  assert.equal(client.getState().context.passportRevision,nextRevision);
  assert.match(client.getState().error,/Apollo Proxy/);
});

test('UX Writer evidence requires the exact source pin and distinguishes edits, partial coverage and different area/release',()=>{
  const scope={fileKey:'Figma',pageId:'p',screenIds:['1:1'],scopeRevision:revision}, scopes=[{overlay:false}];
  const previous={platform:'ab',remoteRunId:'remote',reviewScope:scope,applied:{},capture:{textReport:{facts:{texts:[{text:'До\u00a0оплаты'}],scopes}}},
    result:{skillId:'ux-writer-v2',releaseId:release,skillVersion:'2.0.9',coverageGaps:[],unverifiedTexts:[],findings:[]}};
  const evidence=(run=previous,current=scope,id=release,platform='ab')=>p.uxWriterEvidence(run,current,id,platform);
  assert.deepEqual(evidence(),{runState:'completed',runId:'remote',coverage:'complete',freshness:'current',outcome:'passed',
    unresolvedRequiredCount:0,pin:{...scope,releaseId:release,skillVersion:'2.0.9'}});
  assert.equal(evidence({...previous,applied:{text:'исправлено'}}).freshness,'stale');
  assert.equal(evidence(previous,{...scope,scopeRevision:'a'.repeat(64)}).freshness,'stale');
  assert.equal(evidence(previous,{...scope,screenIds:['2:1']}).freshness,'mismatch');
  assert.equal(evidence(previous,scope,'a'.repeat(64)).freshness,'mismatch');
  assert.equal(evidence(previous,scope,release,'abm').freshness,'mismatch');
  assert.equal(evidence(previous,{...scope,fileKey:null}),null);
  assert.equal(evidence({...previous,reviewScope:null}),null);
  const partial=evidence({...previous,result:{...previous.result,unverifiedTexts:[{nodeId:'3:5'}]}});
  assert.equal(partial.coverage,'partial');assert.equal(partial.outcome,'unknown');
  assert.equal(evidence({...previous,result:{...previous.result,findings:[{priority:'warning'}]}}).outcome,'corrections_required');
});

test('loading and saving v2 preserves an original v1 row, while v1 cannot open or write the new body',async()=>{
  const f=scene();await passport(f);
  const call=rpc(createTextReviewerBridge,f.api,'text-reviewer-request');
  const start=await call('capture',null,WIRE);
  const old={...results(start.result.data.screens),schemaVersion:WIRE,verdict:'fast-track',history:legacy};
  for(const key of ['readiness','recommendation','gates','editorDecision','reviewRevision'])delete old[key];
  assert.equal(p.resultValid(old),true);
  const written=await call('save',{captureId:start.result.captureId,result:old},WIRE);
  const frame=f.nodes.get(written.result.frameId), oldBody=frame.children[0];
  const newCapture=await call('capture',{platform:'ab'});
  assert.deepEqual(newCapture.result.data.history,legacy);
  const result=results(newCapture.result.data.screens,legacy);
  const payload={platform:'ab',captureId:newCapture.result.captureId,result};

  const corrupt=structuredClone(result);
  corrupt.history.runs[0].value.verdict='classic';
  assert.equal((await call('save',{...payload,result:corrupt})).error,'TEXT_REVIEWER_STALE');
  assert.equal((await call('save',{...payload,platform:'abm'})).error,'TEXT_REVIEWER_STALE');
  f.setImage(2);
  assert.equal((await call('save',payload)).error,'TEXT_REVIEWER_STALE');
  f.setImage(1);
  assert.deepEqual(frame.children,[oldBody]);
  assert.equal((await call('save',payload)).result.frameId,frame.id);
  assert.equal(oldBody.removed,true);
  assert.equal(frame.children.length,1);
  assert.equal(frame.children[0].getSharedPluginData(NS,'body'),'apollo-text-review-body-v2');
  assert.deepEqual(captureReview(f.api,WIRE_V2,'ab',hash).data.history,result.history);
  assert.equal((await call('capture',null,WIRE)).error,'TEXT_REVIEWER_HISTORY_CONFLICT');
  assert.equal((await call('save',{captureId:start.result.captureId,result:old},WIRE)).error,'TEXT_REVIEWER_STALE');
  assert.deepEqual(captureReview(f.api,WIRE_V2,'ab',hash).data.history,result.history);
  assert.match(p.reviewCsv(result),/Решение редактора не подтверждено/u);
});

test('a native confirmation request or a nonpending result cannot claim editorial authority',async()=>{
  const f=scene();await passport(f);
  const call=rpc(createTextReviewerBridge,f.api,'text-reviewer-request');
  const {result:read}=await call('capture',{platform:'ab'});
  const candidate=results(read.data.screens,null,'fast_track_candidate');
  assert.equal(p.resultValid(candidate),true);
  assert.equal(p.resultValid(stoppedResult()),true);
  assert.equal(p.resultValid({...stoppedResult(),run:1}),false);
  const fake=structuredClone(candidate);
  fake.editorDecision={status:'confirmed_fast_track'};
  assert.equal(p.resultValid(fake),false);
  assert.equal((await call('save',{captureId:read.captureId,result:fake,platform:'ab'})).error,'TEXT_REVIEWER_STALE');
  const blocked=structuredClone(candidate);
  blocked.gates.uxWriter={status:'blocked',reasons:[reason('ux_writer_stale')]};
  assert.equal(p.resultValid(blocked),false);
  assert.equal((await call('confirm',{actorRef:'current-user'})).error,'TEXT_REVIEWER_STALE');
  assert.equal(f.page.children.some(node=>node.getSharedPluginData(NS,'type')===p.TYPE),false);
  assert.throws(()=>p.reviewCsv(stoppedResult()));
});

test('classic verdict keeps unknown readiness independently from complete or partial basis',()=>{
  for(const basis of ['complete','partial','none']){
    const result=results([{id:'1:1',name:'Оплата'}]);
    result.readiness=result.history.runs[0].readiness={status:'unknown',basis};
    assert.equal(p.resultValid(result),true,basis);
    assert.equal(p.historyValid(result.history,new Set(['1:1'])),true,basis);
  }
  for(const basis of ['complete','partial']){
    const result=stoppedResult();
    result.readiness.basis=basis;
    assert.equal(p.resultValid(result),false,basis);
  }
});

test('new client requires the advertised v2, sends explicit evidence absence, and cannot save a stop',async()=>{
  const transport=[], native=[], scope={fileKey:'Figma',pageId:'p',screenIds:['1:1'],scopeRevision:revision};
  let availableV2=false, responseWire=WIRE_V2;
  const client=createTextReviewerClient({endpoint:'http://fixture',send(message){
    native.push(message);
    const result=message.operation==='inspect'?{status:'ready'}:
      {status:'ready',captureId:'capture',data:{scope,screens:[{id:'1:1',name:'Платёж'}],passportEvidence:null,history:null}};
    client.accept({type:'text-reviewer-reply',requestId:message.requestId,result});
  },request:async(url,options)=>{
    transport.push({url,options});
    if(url.endsWith('/status')) return Response.json({schemaVersion:WIRE,available:true,
      ...(availableV2?{schemaVersions:[WIRE,WIRE_V2],releaseId:release}:{})});
    if(url.endsWith('/cancel')) return Response.json({schemaVersion:WIRE_V2,id:runId,status:'cancelled'});
    return Response.json({schemaVersion:responseWire,id:runId,status:'completed',result:stoppedResult()});
  }});
  client.shown(true);await new Promise(setImmediate);
  await client.start();assert.match(client.getState().error,/поддержкой редакторского ревью v2/);
  assert.deepEqual(native.map(message=>message.operation),['inspect']);
  assert.equal(transport.length,1);
  availableV2=true;responseWire=WIRE;
  await client.start();assert.equal(client.getState().result,null);
  responseWire=WIRE_V2;await client.start();
  const request=transport.find(row=>row.url.endsWith('/runs'));
  assert.equal(JSON.parse(request.options.body).uxWriterEvidence,null);
  assert.equal(JSON.parse(request.options.body).passportEvidence,null);
  assert.equal(JSON.parse(request.options.body).schemaVersion,WIRE_V2);
  assert.equal(client.getState().result.recommendation.status,'stopped');
  await client.save();assert.equal(native.some(message=>message.operation==='save'),false);
});

test('Text Reviewer exports the allowlisted Proxy rejection reason without response data',async t=>{
  const {ORIGINALS_REVISION,originalScripts}=require('../src/skills/shared/editorial-profile');
  const schemaVersion='apollo.text-reviewer.v3',skillVersion='0.5.0';
  const status={schemaVersion:WIRE,schemaVersions:[WIRE,WIRE_V2,schemaVersion],available:true,releaseId:release,
    originals:[{schemaVersion,skillVersion,originalRevision:ORIGINALS_REVISION,
      collectorSha256:originalScripts['text-reviewer/scripts/collect_review.js'],
      rendererSha256:originalScripts['text-reviewer/scripts/render_review.js']}]};
  const exported=[];
  t.mock.method(URL,'createObjectURL',blob=>{exported.push(blob);return 'blob:diagnostic';});
  const document=globalThis.document;
  globalThis.document={createElement:()=>({click(){assert.equal(this.download,'text-reviewer-diagnostics.json');}})};
  t.after(()=>{if(document===undefined)delete globalThis.document;else globalThis.document=document;});
  let client,failure;
  client=createTextReviewerClient({endpoint:'http://fixture',send(message){
    const result=message.operation==='inspect'?
      {status:'ready',scopeId:'fixture',originalsRevision:ORIGINALS_REVISION}:
      {status:'ready',captureId:'fixture',data:{flow:{screens:[]},screenshots:[]}};
    client.accept({type:'text-reviewer-reply',requestId:message.requestId,result});
  },request:async url=>url.endsWith('/status') ? Response.json(status) :
    Response.json({schemaVersion,skillVersion,id:runId,status:'failed',error:failure.code,
      editorialDiagnostics:{schemaVersion:'apollo.editorial-run-diagnostics.v1',skillId:'text-reviewer',
        phase:'validation',status:'failed',failure}})});
  client.shown(true);await new Promise(setImmediate);
  const code='TEXT_REVIEWER_RESPONSE_INVALID';
  for(const [reason,expected] of [
    ['OUTPUT_ORIGINAL_COVERAGE_MISMATCH',{code,reason:'OUTPUT_ORIGINAL_COVERAGE_MISMATCH'}],
    ['OUTPUT_PRIVATE_MODEL_RESPONSE',{code}],
  ]) {
    failure={code,reason,field:'PRIVATE_FIELD',message:'PRIVATE_SCREEN_NAME',raw:'PRIVATE_MODEL_RESPONSE'};
    await client.start();
    client.downloadDiagnostic();
    const bytes=await exported.at(-1).text(),diagnostic=JSON.parse(bytes);
    assert.equal(diagnostic.lastAttempt.status,'failed');
    assert.equal(diagnostic.lastAttempt.editorialDiagnostics.phase,'validation');
    assert.deepEqual(diagnostic.lastAttempt.editorialDiagnostics.failure,expected);
    assert.doesNotMatch(bytes,/PRIVATE/);
  }
});

test('accepted UX Writer native capture supplies the same fingerprint to Reviewer',async t=>{
  const path=require('node:path'),esbuild=require('esbuild');
  const {createV3UiClient}=require('../src/v3-audit/ui-client');
  const transport=require('../src/v3-audit/transport'),dataProtocol=require('../src/v3-audit/protocol');
  const fileId='a'.repeat(64),url='https://ackedze.github.io/design-system_ab/policy.json';
  const manifestBody={schemaVersion:dataProtocol.SCHEMA,entryUrl:url,policyFileId:fileId,files:[{id:fileId,sha256:'b'.repeat(64),bytes:10,urls:[url]}]};
  const digest=createHash('sha256').update(dataProtocol.canonical(manifestBody)).digest('hex');
  const manifest={dataId:digest,...manifestBody};
  const f=scene();f.done.absoluteBoundingBox.x=f.second.absoluteBoundingBox.x;await passport(f);
  const view=Object.assign(f.api,{root:{name:'Fixture'},editorType:'figma',mixed:Symbol('mixed'),getNodeByIdAsync:async id=>f.nodes.get(id)});
  globalThis.figma=view;t.after(()=>delete globalThis.figma);
  const compiled=await esbuild.build({entryPoints:[path.join(__dirname,'../src/v3-audit/native-port.ts')],bundle:true,write:false,
    platform:'node',format:'cjs',supported:{'object-rest-spread':false}});
  const module={exports:{}};
  new Function('require','module','exports',compiled.outputFiles[0].text)(require,module,module.exports);
  let client, port;
  port=module.exports.createV3NativePort({pluginVersion:'0.4.22',readRevision:()=>0,isUnavailable:()=>false,canMutate:()=>true,
    onBusy(){},onMutation(){},post(message){
      if(message.type==='v3-audit-data-request'){
        queueMicrotask(()=>port.accept({type:'v3-audit-data-response',schemaVersion:transport.VERSION,
          requestId:message.requestId,ownerRequestId:message.ownerRequestId,result:manifest}));
      }else client.accept(message);
    }});
  let calls=0;
  client=createV3UiClient({send:message=>port.accept(message),request:async(url,options)=>{
    calls++;
    const body=JSON.parse(options.body);
    assert.equal(body.report.facts.texts.find(item=>item.node.id===f.text.id).text,f.text.characters);
    return Response.json({success:true,run:{id:'ux-run',status:'completed',validation:{skillId:'ux-writer-v2',
      skillVersion:'2.0.9',releaseId:release,coverageGaps:[],unverifiedTexts:[],findings:[]}}});
  }});
  t.after(()=>{client.close();port.close();});
  client.start({requestId:'ux-ledger-run',kind:'texts',uiPreferences:{pickerLabel:'Desktop',pageTypeId:null,shellAuditEnabled:false}});
  const deadline=Date.now()+4000;
  while(client.getState().busy && Date.now()<deadline) await new Promise(setImmediate);
  assert.equal(client.getState().error,'');
  assert.equal(calls,1);
  const original=captureReview(f.api,WIRE_V2,'ab',hash).data.scope;
  const accepted=client.reviewEvidence();
  assert.deepEqual(accepted.reviewScope,original);
  assert.equal(p.uxWriterEvidence(accepted,original,release,'ab').freshness,'current');
  f.text.characters='До оплаты\u202f3 ₽';
  const modified=captureReview(f.api,WIRE_V2,'ab',hash).data.scope;
  assert.equal(p.uxWriterEvidence(accepted,modified,release,'ab').freshness,'stale');
});

test('client can receive a result after the former polling deadline',async t=>{
  const screens=[{id:'1:1',name:'Платёж'}],scope={fileKey:'Figma',pageId:'p',screenIds:['1:1'],scopeRevision:revision};
  let now=Date.now(),polls=0;
  t.mock.method(Date,'now',()=>now);
  const client=createTextReviewerClient({endpoint:'http://fixture',send(message){
    const result=message.operation==='inspect'?{status:'ready'}:
      {status:'ready',captureId:'capture',data:{scope,screens,history:null,passportEvidence:null}};
    client.accept({type:'text-reviewer-reply',requestId:message.requestId,result});
  },request:async(url,options)=>{
    if(url.endsWith('/status')) return Response.json({schemaVersion:WIRE,schemaVersions:[WIRE,WIRE_V2],available:true,releaseId:release});
    if(options.method==='POST') return Response.json({schemaVersion:WIRE_V2,id:runId,status:'analyzing'});
    if(++polls===1){
      now+=300000;
      return Response.json({schemaVersion:WIRE_V2,id:runId,status:'analyzing'});
    }
    return Response.json({schemaVersion:WIRE_V2,id:runId,status:'completed',result:results(screens)});
  }});
  client.shown(true);await new Promise(setImmediate);
  await client.start();
  assert.equal(polls,2);
  assert.equal(client.getState().error,'');
  assert.equal(client.getState().result.recommendation.status,'classic');
});

test('cancel sends the same version and run key without accepting a late completed response',async()=>{
  const scope={fileKey:'Figma',pageId:'p',screenIds:['1:1'],scopeRevision:revision};
  const sent=[], native=[];
  let posted;
  const started=new Promise(resolve=>{posted=resolve;});
  const client=createTextReviewerClient({endpoint:'http://fixture',send(message){
    native.push(message);
    if(message.operation==='cancel')return;
    const result=message.operation==='inspect'?{status:'ready'}:
      {status:'ready',captureId:'capture',data:{scope,screens:[{id:'1:1',name:'Платёж'}],history:null,passportEvidence:null}};
    client.accept({type:'text-reviewer-reply',requestId:message.requestId,result});
  },request:async(url,options)=>{
    sent.push({url,options});
    if(url.endsWith('/status')) return Response.json({schemaVersion:WIRE,schemaVersions:[WIRE,WIRE_V2],available:true,releaseId:release});
    if(url.endsWith('/runs')) {
      posted();
      return Response.json({schemaVersion:WIRE_V2,id:runId,status:'awaiting_approval'});
    }
    return Response.json({schemaVersion:WIRE_V2,id:runId,status:'cancelled'});
  }});
  client.shown(true);await new Promise(setImmediate);
  const reviewing=client.start();await started;await new Promise(setImmediate);
  assert.equal(client.getState().phase,'awaiting_approval');
  client.cancel();await reviewing;
  const [post,cancel]=sent.slice(1);
  assert.equal(cancel.url,'http://fixture/runs/'+runId+'/cancel');
  assert.deepEqual(cancel.options.headers,post.options.headers);
  assert.equal(native.find(message=>message.operation==='cancel').schemaVersion,WIRE_V2);
  assert.equal(client.getState().result,null);
  assert.match(client.getState().error,/остановлено/);
});


test('review save hugs its sections and repairs a previously clipped review without replacing its frame',async()=>{
  const f=scene({figmaSizing:true});await passport(f);
  const call=rpc(createTextReviewerBridge,f.api,'text-reviewer-request');
  async function next(){
    const {result:capture}=await call('capture',{platform:'ab'});
    return {platform:'ab',captureId:capture.captureId,result:results(capture.data.screens,capture.data.history)};
  }
  const first=await call('save',await next());
  assert.equal(first.error,undefined);
  const frame=f.nodes.get(first.result.frameId),body=frame.children[0];
  assert.equal(body.layoutSizingVertical,'HUG');
  assert.equal(frame.layoutSizingVertical,'HUG');
  assert.ok(body.height>1 && frame.height>=body.height);

  frame.x=917;frame.y=128;
  body.resize(640,1);frame.resize(640,1);
  assert.equal(body.height,1);assert.equal(frame.height,1);
  assert.ok(body.children.some(node=>node.height>1));
  const update=await next(), before=f.page.children.slice();
  const liveBefore=Array.from(f.nodes.values()).filter(node=>!node.removed).length;
  frame.failHugOnce=true;
  assert.equal((await call('save',update)).error,'TEXT_REVIEWER_WRITE_FAILED');
  assert.deepEqual(f.page.children,before);
  assert.deepEqual(frame.children,[body]);
  assert.equal(frame.height,1);
  assert.equal(frame.layoutSizingVertical,'FIXED');
  assert.equal(Array.from(f.nodes.values()).filter(node=>!node.removed).length,liveBefore);

  assert.equal((await call('save',update)).result.frameId,frame.id);
  assert.equal(body.removed,true);
  assert.equal(frame.children.length,1);
  assert.equal(frame.children[0].layoutSizingVertical,'HUG');
  assert.ok(frame.height>=frame.children[0].height && frame.height>1);
  assert.deepEqual([frame.x,frame.y],[917,128]);
  assert.deepEqual(captureReview(f.api,WIRE_V2,'ab',hash).data.history,update.result.history);

  frame.resize(640,480);
  assert.equal((await call('save',await next())).result.frameId,frame.id);
  assert.equal(frame.height,480);
  assert.equal(frame.layoutSizingVertical,'FIXED');
});
