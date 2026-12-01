const assert = require('node:assert/strict');
const test = require('node:test');
const { createTaskPassportBridge, captureFlow, readPassportEditorialContext } = require('../src/skills/task-passport/native');
const { WIRE, WIRE_V2, PLACEHOLDER, EDITORIAL_FIELDS, briefError, passportCsv, resultValid } = require('../src/skills/task-passport/protocol');

function canvas() {
  let last = 0;
  const nodes = new Map();
  function node(type,name) {
    const data = new Map();
    const layer = {id:''+(++last),type,name,visible:true,opacity:1,children:[],parent:null,removed:false,
      absoluteBoundingBox:{x:100,y:100,width:400,height:800},
      setSharedPluginData:(ns,key,value) => data.set(ns+key,value),
      getSharedPluginData:(ns,key) => data.get(ns+key)||'',
      setPluginData:(key,value) => data.set(key,value),
      getPluginData:key => data.get(key)||'',
      resize(width) { this.width = width; },
      remove() {
        if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this),1);
        this.parent = null;
        this.removed = true;
      },
      appendChild(child) { this.insertChild(this.children.length,child); },
      insertChild(index,child) {
        if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child),1);
        this.children.splice(index,0,child);
        child.parent = this;
      },
    };
    nodes.set(layer.id,layer);
    return layer;
  }
  const page = node('PAGE','Демо');
  const section = node('SECTION','Новый платёж');
  const form = node('FRAME','Сумма'), success = node('FRAME','Готово');
  success.absoluteBoundingBox.x += 500;
  const button = Object.assign(node('INSTANCE','Button'),{reactions:[{actions:[{type:'NODE',destinationId:success.id}]}]});
  const label = Object.assign(node('TEXT','Label'),{characters:'Подписать'});
  button.appendChild(label);
  const hidden = Object.assign(node('GROUP','Приватная заметка'),{visible:false});
  hidden.appendChild(Object.assign(node('TEXT','Не читается'),{characters:'Не отправлять'}));
  form.appendChild(button);
  form.appendChild(hidden);
  section.appendChild(form);
  section.appendChild(success);
  page.appendChild(section);
  const connector = Object.assign(node('CONNECTOR','Стрелка'),{
    connectorStart:{endpointNodeId:label.id},connectorEnd:{endpointNodeId:success.id},
  });
  page.appendChild(connector);
  page.selection = [section];
  const api = {
    currentPage:page,fileKey:'fixture-file',loadFontAsync:async () => {},
    createFrame() { const frame = node('FRAME',''); page.appendChild(frame); return frame; },
    createText() { const text = node('TEXT',''); page.appendChild(text); return text; },
  };
  return {api,page,section,label,success,nodes};
}

const draft = {status:'draft',sections:[{title:'Контекст',rows:[{label:'Действие',items:[
  {value:'Подписать',source:'layout',screen:'Сумма',quote:'Подписать'},
]}]}]};
const v2Draft = {
  ...draft,sections:[{title:'Флоу',rows:[{...draft.sections[0].rows[0],label:'Целевое действие'}]}],
  editorialContext:{readiness:'insufficient',
    fields:{task_type:'missing',origin:'vague',goal:'missing',action:'grounded',required_copy:'missing'},
    links:[{from:'s1',to:'s2',signal:'prototype',confidence:'high',confirmation:'observed'}]},
};

function bridge(api, options = {}) {
  let sequence = 0;
  const pending = new Map();
  const native = createTaskPassportBridge({api,hash:JSON.stringify,...options,post:message => {
    pending.get(message.requestId)(message);
    pending.delete(message.requestId);
  }});
  const call = (operation,payload,schemaVersion = WIRE) => new Promise(resolve => {
    const requestId = 'request-'+(++sequence);
    pending.set(requestId,resolve);
    assert.equal(native.accept({type:'task-passport-request',schemaVersion,requestId,operation,payload}),true);
  });
  call.busy = native.busy;
  return call;
}

test('reads visible selected screens, identifies actions and binds arrows and prototype', () => {
  const {api} = canvas();
  const {snapshot} = captureFlow(api);
  assert.deepEqual(snapshot.screens.map(s => s.name),['Сумма','Готово']);
  assert.deepEqual(snapshot.screens[0].texts,['Подписать']);
  assert.deepEqual(snapshot.screens[0].buttons,['Подписать']);
  assert.deepEqual(snapshot.links,[
    {from:'s1',to:'s2',signal:'prototype'},{from:'s1',to:'s2',signal:'connector'},
  ]);
});

test('editorial review reads live passport fields, guards visual freshness and replaces only its own body', async () => {
  const {api,page,section,label,success,nodes} = canvas();
  const passport = bridge(api);
  const {captureReview,createTextReviewerBridge} = require('../src/skills/text-reviewer/native');
  const p = require('../src/skills/text-reviewer/protocol');
  let pngVersion = 1;
  for (const screen of section.children) Object.assign(screen,{width:400,height:800,exportAsync:async () => Uint8Array.of(pngVersion)});
  api.base64Encode = bytes => Buffer.from(bytes).toString('base64');
  assert.equal(captureReview(api).status,'missing');
  const start = await passport('capture',null);
  const rows = p.REQUIRED.map(field => ({label:p.LABELS[field],items:[{value:field === 'goal'?'Нужно заполнить':'Сведения '+field,source:'missing',screen:null,quote:null}]}));
  const written = await passport('save',{captureId:start.result.captureId,result:{status:'draft',sections:[{title:'Паспорт',rows}]}});
  const frame = nodes.get(written.result.frameId);
  assert.deepEqual(captureReview(api).missing,['Цель бизнеса']);
  const value = frame.children[0].children.find(n => n.name === 'Паспорт').children.find(n => n.getSharedPluginData(p.NS,'review-field') === 'goal');
  value.characters = 'Уменьшить ошибки при оплате';
  assert.equal(captureReview(api).data.passport.find(x => x.field === 'goal').text,value.characters);
  value.setSharedPluginData(p.NS,'review-field','');
  assert.equal(captureReview(api).data.passport.find(x => x.field === 'goal').text,value.characters);
  assert.equal(captureReview(api).data.screens[0].texts[0].id,label.id);
  const pending=new Map(); let sequence=0;
  const native=createTextReviewerBridge({api,hash:JSON.stringify,post:message => pending.get(message.requestId)(message)});
  const call=(operation,payload) => new Promise(resolve => {
    const requestId='review-'+(++sequence);
    pending.set(requestId,resolve);
    native.accept({type:'text-reviewer-request',schemaVersion:p.WIRE,requestId,operation,payload});
  });
  const resultFor=(read,run) => {
    const screens=read.data.screens.map(({id,name}) => ({id,name}));
    const date='2026-11-30T12:00:00Z', verdict='fast-track';
    return {schemaVersion:p.WIRE,name:read.data.name,verdict,run,date,screens,
      gaps:[],coverage:[],findings:[],toFastTrack:[],comparison:null,hub:null,counts:{red:0,yellow:0,nonText:0},
      history:{version:1,run,open:[],runs:[{run,date,verdict,model:'fake',version:'0.2.0'}],stats:{given:0,asRecommended:0,ownWay:0,dropped:0}}};
  };
  const {result:read}=await call('capture');
  assert.equal(read.data.screens[0].image,'data:image/png;base64,AQ==');
  pngVersion=2;
  assert.equal((await call('save',{captureId:read.captureId,result:resultFor(read,1)})).error,'TEXT_REVIEWER_STALE');
  pngVersion=1;
  const {result:saved}=await call('save',{captureId:read.captureId,result:resultFor(read,1)});
  const reviewFrame=nodes.get(saved.frameId), previous=reviewFrame.children[0];
  assert.equal(captureReview(api).data.history.run,1);
  page.selection=[success,frame];
  assert.equal(captureReview(api).data.history,null);
  page.selection=[section];
  const {result:again}=await call('capture');
  const createText=api.createText;
  api.createText=() => { throw Error('native refusal'); };
  assert.equal((await call('save',{captureId:again.captureId,result:resultFor(again,2)})).error,'TEXT_REVIEWER_WRITE_FAILED');
  assert.deepEqual(reviewFrame.children,[previous]);
  assert.equal(captureReview(api).data.history.run,1);
  api.createText=createText;
  assert.deepEqual((await call('save',{captureId:again.captureId,result:resultFor(again,2)})).result,saved);
  assert.equal(previous.removed,true);
  assert.equal(captureReview(api).data.history.run,2);
  assert.equal(label.characters,'Подписать');
});

test('passport tags editorial fields and excludes review frames from editorial capture', async () => {
  const {api,section,label,nodes} = canvas();
  const passport = bridge(api);
  const {result:started} = await passport('capture',null);
  const rows = [
    {label:' Действие ',value:'Подписать'},
    {label:' Цель бизнеса ',value:'Уменьшить число ошибок'},
    {label:'Новая фича или доработка',value:'Доработка'},
  ].map(({label,value}) => ({label,items:[{value,source:'brief',screen:null,quote:null}]}));
  const {result:saved} = await passport('save',{
    captureId:started.captureId,result:{status:'draft',sections:[{title:'Паспорт',rows}]},
  });
  const group = nodes.get(saved.frameId).children[0].children.find(node => node.name === 'Паспорт');
  const tagged = group.children.filter(node => node.getSharedPluginData('neuroredakciya','review-field'));
  assert.deepEqual(tagged.map(node => [node.getSharedPluginData('neuroredakciya','review-field'),node.characters]),[
    ['goal','Уменьшить число ошибок'],['task_type','Доработка'],
  ]);
  assert.ok(group.children.some(node => node.characters === 'Подписать'));

  const review = api.createFrame();
  review.name = 'Ревью';
  review.setSharedPluginData('neuroredakciya','type','apollo-text-review');
  section.appendChild(review);
  const capture = captureFlow(api,{review:true});
  assert.deepEqual(capture.snapshot.screens.map(screen => screen.name),['Сумма','Готово']);
  assert.deepEqual(capture.reviewTexts.get(capture.screenIds[0]),[{id:label.id,text:'Подписать',role:'button'}]);
});

test('save checks the current text after loading fonts and updates the same frame', async () => {
  const {api,page,label,nodes} = canvas(), call = bridge(api);
  const {result:{captureId}} = await call('capture',null);
  const save = {captureId,result:draft};
  const {result:first} = await call('save',save);
  assert.equal(first.updated,false);
  const current = nodes.get(first.frameId);
  const previousBody = current.children[0];
  const {result:second} = await call('save',save);
  assert.deepEqual(second,{frameId:first.frameId,updated:true});
  assert.equal(previousBody.removed,true);

  const body = current.children[0];
  const createText = api.createText;
  api.createText = () => { throw Error('Figma rejected creation'); };
  assert.equal((await call('save',save)).error,'TASK_PASSPORT_WRITE_FAILED');
  assert.deepEqual(current.children,[body]);
  api.createText = createText;

  api.loadFontAsync = async () => { label.characters = 'Другой текст'; };
  assert.equal((await call('save',save)).error,'TASK_PASSPORT_STALE');
  assert.equal(page.children.filter(n => n.getSharedPluginData('neuroredakciya','type') === 'task-passport').length,1);
  assert.deepEqual(current.children,[body]);
});

test('v2 preflight rejects empty and obvious placeholders but keeps meaningful short briefs', () => {
  for (const value of ['', ' \t  ', PLACEHOLDER, '—','123','тест','asdf','нет','аааа','x x x','Бриф\0']) assert.notEqual(briefError(value),'',value);
  for (const value of ['Доработка платежей.', 'Fix checkout', 'Fix НДС', 'Тест нового платежа', 'Доработка лимита ₽500',
    'а'.repeat(7996)+' руб',PLACEHOLDER+'\nДоработка комиссии']) assert.equal(briefError(value),'');
  assert.match(briefError('а'.repeat(8001)),/8 000/);
});

test('legacy CSV preserves exact output and still neutralizes formulas', () => {
  const formula = structuredClone(draft);
  formula.sections[0].rows[0].items[0].value = '=1+1';
  const csv = passportCsv(formula);
  assert.ok(csv.includes('"\'=1+1"'));
  assert.ok(csv.includes('Из макета · Сумма'));
  assert.equal(passportCsv(v2Draft),passportCsv({status:'draft',sections:v2Draft.sections}));
});

test('v2 result checks exact refusal shape, grounded facts and each observed link', () => {
  const {snapshot} = captureFlow(canvas().api);
  assert.equal(resultValid({status:'brief_insufficient',questions:['Зачем меняется оплата?']},WIRE_V2),true);
  for (const result of [{status:'brief_insufficient',questions:[' ']},{status:'brief_insufficient',questions:['Что?'],sections:[]},
    {status:'brief_insufficient',questions:Array(33).fill('Что?')}]) assert.equal(resultValid(result,WIRE_V2),false);
  assert.equal(resultValid(v2Draft,WIRE_V2,snapshot),true);
  assert.equal(resultValid(draft,WIRE_V2,snapshot),false);
  assert.equal(resultValid(v2Draft,WIRE_V2,{screens:{length:1},links:[]}),false);
  assert.equal(resultValid(v2Draft,WIRE_V2,{screens:[{}],links:[]}),false);
  for (const change of [
    result => { result.editorialContext.readiness='sufficient'; },
    result => { result.editorialContext.fields.goal='grounded'; },
    result => { result.sections[0].rows[0].items[0].source='hypothesis'; },
    result => { result.sections[0].rows[0].items[0].quote='Нет такой цитаты'; },
    result => { result.editorialContext.links[0].signal='geometry'; },
    result => { result.editorialContext.links[0].to='s3'; },
    result => { result.editorialContext.links[0].confidence='certain'; },
    result => { result.editorialContext.links.push(result.editorialContext.links[0]); },
  ]) {
    const bad = structuredClone(v2Draft);
    change(bad);
    assert.equal(resultValid(bad,WIRE_V2,snapshot),false);
  }
  const inferred = structuredClone(v2Draft);
  inferred.editorialContext.links = [{from:'s2',to:'s1',signal:'geometry',confirmation:'unconfirmed',confidence:'high'}];
  assert.equal(resultValid(inferred,WIRE_V2,snapshot),true);
});

test('v2 saves proof on its own body, preserves the legacy reader and clears proof on an explicit v1 replacement', async () => {
  const {api,section,label,nodes} = canvas(), call = bridge(api);
  const {captureReview} = require('../src/skills/text-reviewer/native');
  const capture = captureFlow(api);
  const read = body => readPassportEditorialContext(body,capture,JSON.stringify);
  const metadataKey = 'task-passport-editorial-v2';
  const {result:legacy} = await call('capture',null);
  const {result:first} = await call('save',{captureId:legacy.captureId,result:draft});
  const frame = nodes.get(first.frameId), oldBody = frame.children[0];
  assert.equal(read(oldBody).editorialContext.readiness,'unknown');
  assert.equal(oldBody.getPluginData(metadataKey),'');
  assert.deepEqual(frame.children,[oldBody]);

  const {result:start} = await call('capture',null,WIRE_V2);
  const save = {captureId:start.captureId,result:structuredClone(v2Draft)};
  for (const [key,name] of Object.entries(EDITORIAL_FIELDS)) {
    if (key === 'action') continue;
    save.result.sections[0].rows.push({label:name,items:[{value:'Сведения: '+name,source:'none',screen:null,quote:null}]});
  }
  assert.equal((await call('save',save)).error,'TASK_PASSPORT_STALE');
  const invalid = structuredClone(save);
  invalid.result.editorialContext.links[0].to='s99';
  assert.equal((await call('save',invalid,WIRE_V2)).error,'TASK_PASSPORT_STALE');

  const createFrame = api.createFrame;
  api.createFrame = () => {
    const node = createFrame();
    node.setPluginData = () => {};
    return node;
  };
  assert.equal((await call('save',save,WIRE_V2)).error,'TASK_PASSPORT_WRITE_FAILED');
  assert.deepEqual(frame.children,[oldBody]);
  api.createFrame = createFrame;
  api.loadFontAsync = async () => { label.characters = 'Изменилось'; };
  assert.equal((await call('save',save,WIRE_V2)).error,'TASK_PASSPORT_STALE');
  assert.deepEqual(frame.children,[oldBody]);
  api.loadFontAsync = async () => {};
  label.characters = 'Подписать';

  assert.deepEqual((await call('save',save,WIRE_V2)).result,{frameId:frame.id,updated:true});
  const body = frame.children[0], stored = body.getPluginData(metadataKey);
  assert.equal(oldBody.removed,true);
  assert.deepEqual(read(body),{editorialContext:v2Draft.editorialContext,
    screenMap:section.children.map((node,index) => ({snapshotId:'s'+(index+1),nodeId:node.id}))});
  assert.equal(readPassportEditorialContext(body,{...capture,fileKey:'foreign'},JSON.stringify).editorialContext.readiness,'unknown');
  const wrongMap = JSON.parse(stored);
  wrongMap.screenMap[0].nodeId = 'unknown';
  body.setPluginData(metadataKey,JSON.stringify(wrongMap));
  assert.equal(read(body).editorialContext.readiness,'unknown');
  body.setPluginData(metadataKey,stored);
  const value = body.children.find(node => node.name === 'Флоу').children.find(node => node.characters === 'Подписать');
  for (const screen of section.children) Object.assign(screen,{width:400,height:800,exportAsync:async () => Uint8Array.of(1)});
  api.base64Encode = bytes => Buffer.from(bytes).toString('base64');
  assert.equal(captureReview(api).data.passport.find(row => row.field === 'action').text,'Подписать');
  value.characters = 'Ручная правка';
  assert.equal(read(body).editorialContext.readiness,'unknown');
  assert.equal(captureReview(api).data.passport.find(row => row.field === 'action').text,'Ручная правка');

  const {result:again} = await call('capture',null);
  assert.deepEqual((await call('save',{captureId:again.captureId,result:draft})).result,{frameId:frame.id,updated:true});
  assert.equal(read(frame.children[0]).editorialContext.readiness,'unknown');
});

test('capture can read during another task; save keeps its busy and post-await freshness guards', async () => {
  const {api,page} = canvas(), original = page.children.slice();
  let otherBusy = true;
  const call = bridge(api,{isBusy:() => otherBusy});
  const read = await call('capture',null);
  assert.equal(read.error,undefined);
  assert.equal(read.result.snapshot.screens.length,2);
  assert.deepEqual(page.children,original);
  assert.equal(call.busy(),false);
  const save = {captureId:read.result.captureId,result:draft};
  assert.equal((await call('save',save)).error,'TASK_PASSPORT_BUSY');
  otherBusy = false;
  let release;
  // Both fonts share one host wait so the other operation can start before write.
  const fonts = new Promise(resolve => { release = resolve; });
  api.loadFontAsync = () => fonts;
  const saving = call('save',save);
  assert.equal(call.busy(),true);
  assert.equal((await call('capture',null)).error,'TASK_PASSPORT_BUSY');
  otherBusy = true;
  release();
  assert.equal((await saving).error,'TASK_PASSPORT_STALE');
  assert.equal(call.busy(),false);
  assert.deepEqual(page.children,original);
});

test('passport formation is independent of other tasks; own duplicate start and native writes stay guarded', async () => {
  const { createTaskPassportClient } = require('../src/skills/task-passport/client');
  let otherBusy = true, finish, saved, client, ready;
  const reached = new Promise(resolve => { ready = resolve; });
  const messages = [], requests = [], {snapshot} = captureFlow(canvas().api);
  client = createTaskPassportClient({endpoint:'http://fixture',isBusy:() => otherBusy,
    send(message) {
      messages.push(message);
      const reply = result => client.accept({type:'task-passport-reply',requestId:message.requestId,result});
      if (message.operation === 'capture') queueMicrotask(() => reply({captureId:'own-capture',snapshot}));
      else saved = () => reply({frameId:'saved-frame'});
    },
    request(url, options) {
      if (url.endsWith('/status')) return Promise.resolve(Response.json({schemaVersions:[WIRE,WIRE_V2]}));
      requests.push({url,options});ready();
      return new Promise(resolve => { finish = () => resolve(Response.json({schemaVersion:WIRE_V2,
        id:'run_a33681d8-e5b6-41c1-a499-e40a54186d57',status:'completed',result:v2Draft})); });
    },
  });
  client.selection({pageId:'page',id:'flow',name:'Флоу',valid:true});client.refresh();
  client.edit('Доработка платежей.');
  assert.equal(client.getState().available,false);
  const forming = client.start();
  await Promise.race([reached,forming]);
  assert.equal(requests.length,1,'formation can start while another task is busy');
  assert.equal(client.busy(),false,'read-only formation must not block another tool');
  await client.start();
  assert.equal(requests.length,1,'same passport cannot start twice');
  finish();await forming;
  assert.equal(client.getState().phase,'draft');
  await client.save();
  assert.equal(messages.filter(m => m.operation === 'save').length,0);
  otherBusy = false;client.refresh();
  const saving = client.save();
  assert.equal(client.busy(),true,'native save keeps the shared write gate');
  saved();await saving;
  assert.equal(client.getState().saved,true);
  assert.equal(client.busy(),false);
});

test('client gates capture on explicit v2 and keeps the brief on cancellation or an invalid response', async () => {
  const {createTaskPassportClient} = require('../src/skills/task-passport/client');
  const {snapshot} = captureFlow(canvas().api);
  const id = 'run_a33681d8-e5b6-41c1-a499-e40a54186d57';
  let capability = null, version = WIRE_V2, requests = [], messages = [], begun = 0, postedBrief;
  const client = createTaskPassportClient({endpoint:'http://fixture',telemetry:{
    begin() { begun++; return {finish() {}}; },request(_,url,options) { return request(url,options); },
  },request,send(message) {
    messages.push(message);
    client.accept({type:'task-passport-reply',requestId:message.requestId,result:{captureId:'capture',snapshot}});
  }});
  function request(url,options) {
    requests.push(url);
    if (url.endsWith('/status')) {
      if (capability === 'pending') return new Promise((_,reject) => {
        options.signal.addEventListener('abort',() => reject(options.signal.reason),{once:true});
      });
      return Promise.resolve(capability ? Response.json(capability) : new Response(null,{status:404}));
    }
    postedBrief = JSON.parse(options.body).brief;
    return Promise.resolve(Response.json({schemaVersion:version,id,status:'completed',result:{status:'brief_insufficient',questions:['Что?'],extra:true}}));
  }
  client.selection({pageId:'page',id:'flow',name:'Флоу',valid:true});
  client.edit(PLACEHOLDER);
  await client.start();
  client.edit('asdf');
  await client.start();
  assert.match(client.getState().error,/Опишите, что меняется/);
  assert.equal(client.getState().brief,'asdf');
  assert.equal(client.getState().briefInvalid,true);
  assert.deepEqual([requests.length,messages.length,begun],[0,0,0]);
  client.edit('  Fix НДС.  ');
  for (capability of [null,{}, {schemaVersions:[WIRE]}]) {
    await client.start();
    assert.match(client.getState().error,/Обновите Apollo Proxy/);
  }
  assert.deepEqual([requests.length,messages.length,begun],[3,0,0]);
  capability = 'pending';
  const starting = client.start();
  await Promise.resolve();
  client.cancel();
  await starting;
  assert.match(client.getState().error,/остановлена/);
  assert.deepEqual([requests.length,messages.length,begun],[4,0,0]);
  assert.equal(client.getState().brief,'  Fix НДС.  ');
  capability = {schemaVersions:[WIRE,WIRE_V2]};
  version = WIRE;
  await client.start();
  assert.match(client.getState().error,/Обновите Apollo Proxy/);
  client.edit('Fix checkout');
  version = WIRE_V2;
  await client.start();
  assert.match(client.getState().error,/В ответе не хватает/);
  assert.equal(client.getState().result,null);
  assert.equal(postedBrief,'Fix checkout');
  assert.equal(client.getState().brief,'Fix checkout');
  assert.equal(messages.every(message => message.operation === 'capture' && message.schemaVersion === WIRE_V2),true);
});
