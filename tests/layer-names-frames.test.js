const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createLayerNamesBridge}=require('../src/skills/layer-names/native');
const {createLayerNamesClient}=require('../src/skills/layer-names/client');
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const capabilities={version:2,provider:'codex',model:'fixture',available:true,reason:null,visual:true,large:true,contextNames:true};
function scene(visual=false){
  let seq=0,client,respond=r=>r;
  const calls=[],events=[],messages=[];
  function add(parent,type,name,extra={}){
    const node={id:'99:'+(++seq),parent,type,name,children:[],visible:true,width:390,height:844,...extra};
    parent?.children.push(node);return node;
  }
  const page=add(null,'PAGE','Страница'),section=add(page,'SECTION','Личный макет'),group=add(section,'GROUP','Группа');
  const first=add(group,'FRAME','Frame 98765'),second=add(section,'FRAME',''),kept=add(section,'FRAME','Перевод');
  const inner=add(first,'FRAME','Frame 123');
  add(first,'TEXT','Amount',{characters:'10 000 ₽',fontSize:48});
  add(inner,'TEXT','hidden',{characters:'Скрытый текст',visible:false,fontSize:70});
  const title=add(inner,'TEXT','Title',{characters:'Выбор получателя',fontSize:24,autoRename:true});
  add(add(first,'INSTANCE','[D] Button'),'TEXT','label',{characters:'Выбрать',autoRename:true});
  add(second,'TEXT','Заголовок',{characters:'Ошибка перевода',autoRename:true});
  add(kept,'TEXT','Title',{characters:'Другое содержание',autoRename:true});
  page.selection=[section,first];
  const bridge=createLayerNamesBridge({api:{currentPage:page,commitUndo(){},base64Encode:bytes=>Buffer.from(bytes).toString('base64')},hash,post:m=>{messages.push(m);queueMicrotask(()=>client.accept(m));}});
  client=createLayerNamesClient({send:m=>bridge.accept(m),
    beforeOperation:async()=>events.push('proxy'),
    onOperation:kind=>({agent:()=>events.push('agent'),finish:s=>events.push(kind+' '+s)}),
    async request(url,options){
      const body=options.body && JSON.parse(options.body);
      calls.push({url,body,headers:options.headers,signal:options.signal});
      const result={names:body?.screens.map((s,i)=>({screenId:s.id,name:['Получатель перевода','Ошибка отправки','Сумма перевода'][i]})).reverse()};
      const reply=body?{version:body.version,provider:body.provider,model:body.model,revision:body.revision,requestId:body.requestId,result}:{...capabilities,visual};
      const value=await respond(reply,body);
      return {ok:true,json:async()=>value};
    }});
  client.selection({pageId:page.id,id:section.id,valid:true});client.cancelView(true);
  return {client,page,first,second,kept,inner,section,add,title,calls,events,bridge,messages,state:client.getState,reply:fn=>{respond=fn;}};
}
test('frame capture deduplicates roots, protects linked objects and never requests Proxy for local analysis',async()=>{
  const s=scene();
  for(const props of [{visible:false},{locked:true},{opacity:0},{componentPropertyReferences:{visible:'x'}},{getPluginDataKeys:()=>['mapping']}]){
    s.add(s.section,'FRAME','Frame 2',props);
  }
  for(const type of ['INSTANCE','COMPONENT','COMPONENT_SET','SLOT'])s.add(s.add(s.section,type,'Container'),'FRAME','Frame 4');
  await s.client.start();
  assert.deepEqual(s.state().snapshot.nodes.map(n=>n.nodeId),[s.first.id,s.second.id,s.kept.id]);
  assert.deepEqual(s.state().plan.changes.map(n=>n.newName),['Выбор получателя','Ошибка перевода']);
  assert.equal(s.calls.length,0);assert.deepEqual(s.events,['layer-names-run completed']);
  const invalid={...s.state().plan.changes[0],nodeId:s.inner.id,oldName:s.inner.name};
  s.bridge.accept({type:'layer-names-request',operation:'register',schemaVersion:s.state().snapshot.schemaVersion,requestId:'test',
    payload:{snapshotId:s.state().snapshot.snapshotId,plan:{changes:[invalid]}}});
  assert.match(s.messages.at(-1).error,/несовместимы/);
  s.client.toggle(s.first.id);s.client.edit(s.second.id,'Ошибка списания');
  await s.client.apply();
  assert.equal(s.state().result.complete,true);assert.equal(s.first.name,'Frame 98765');assert.equal(s.second.name,'Ошибка списания');
  assert.equal(s.inner.name,'Frame 123');assert.equal(s.title.autoRename,true);
  await s.client.undo();assert.equal(s.second.name,'');assert.equal(s.state().status,'undone');
});
test('duplicates, occupied variants, emoji and uncertain names remain reviewable',async()=>{
  const s=scene();s.first.name='📄 Счёт';s.second.name=' 📄 счет ';s.title.characters='Перевод';
  const unknown=s.add(s.section,'FRAME','Frame 42');
  await s.client.start();
  assert.deepEqual(s.state().plan.changes.map(c=>c.newName),['📄 Перевод · 01','📄 Ошибка перевода','Экран 04']);
  assert.ok(!s.state().selected.includes(unknown.id));
  s.client.edit(s.first.id,'Перевод');assert.match(s.client.frameProblem(),/эмодзи/);
  s.client.edit(s.first.id,'📄 Перевод');assert.match(s.client.frameProblem(),/занято/);
  await s.client.apply();assert.equal(s.first.name,'📄 Счёт');
  s.client.edit(unknown.id,'Выписка');assert.ok(s.state().selected.includes(unknown.id));
});
test('keep meaningful punctuation, exclude buttons from headings and tolerate large screen trees',async()=>{
  const s=scene();s.first.name='Счёт +';s.second.name='Счёт −';
  const screen=s.add(s.section,'FRAME','Frame 22');
  s.add(s.add(screen,'INSTANCE','Button'),'TEXT','Label',{characters:'Дальше',fontSize:24});
  for(let i=0;i<3100;i++)s.add(screen,'RECTANGLE','фон');
  await s.client.start();
  assert.deepEqual(s.state().plan.changes.map(c=>c.nodeId),[screen.id]);assert.deepEqual(s.state().selected,[]);
  assert.deepEqual(s.state().frames.at(-1).actions,['Дальше']);
});
test('a prominent nested heading near the top outranks a later section named Title in both naming paths',async()=>{
  const s=scene();s.page.selection=[s.first];
  Object.assign(s.first,{width:1600,height:4243,absoluteBoundingBox:{x:300,y:-5000,width:1600,height:4243}});
  Object.assign(s.title,{fontSize:30,characters:'Способы доставки',absoluteBoundingBox:{x:400,y:-4127,width:500,height:40}});
  const hero=s.add(s.first,'FRAME','Hero',{y:96});
  s.add(hero,'TEXT','value',{characters:'Заказ с доставкой',fontSize:40,y:40,absoluteBoundingBox:{x:400,y:-4864,width:500,height:48}});
  s.add(s.first,'TEXT','Title',{characters:'Меню',fontSize:14,y:8});
  s.add(s.first,'TEXT','Title',{characters:'Текст за границей',fontSize:96,absoluteBoundingBox:{x:400,y:-5200,width:300,height:100}});
  s.add(s.add(s.first,'INSTANCE','Button'),'TEXT','Title',{characters:'Оформить',fontSize:64,y:10});
  await s.client.start();
  assert.equal(s.state().plan.changes[0].newName,'Заказ с доставкой');
  s.first.name='[D] ShopPage';
  await s.client.start();assert.equal(s.state().status,'empty');
  await s.client.smartNames();
  const {targets,data}=s.state().draft;
  assert.equal(targets[0].oldName,'[D] ShopPage');
  assert.equal(data.screens[0].name,'Заказ с доставкой');
  assert.doesNotMatch(JSON.stringify(data),/ShopPage|Способы доставки/);
  assert.equal(s.first.name,'[D] ShopPage');assert.equal(s.calls.length,1);
});
test('position uses the outer frame, ignores canvas offsets and breaks ties independently of traversal order',async()=>{
  const s=scene();s.page.selection=[s.first];s.first.y=-2500;
  s.inner.y=520;s.title.y=0;s.title.fontSize=28;
  const hero=s.add(s.first,'FRAME','Hero',{y:50});
  const top=s.add(hero,'TEXT','value',{characters:'Мои заказы',fontSize:24,y:40});
  await s.client.start();assert.equal(s.state().frames[0].title,'Мои заказы');
  s.first.children.reverse();s.first.y=6000;
  await s.client.start();assert.equal(s.state().frames[0].title,'Мои заказы');
  top.fontSize=28;hero.y=480;
  await s.client.start();assert.equal(s.state().frames[0].title,'Выбор получателя');
});
test('changing actual text position invalidates the heading before consent',async()=>{
  const s=scene();s.page.selection=[s.first];
  s.first.absoluteBoundingBox={x:0,y:200,width:390,height:844};
  s.title.absoluteBoundingBox={x:10,y:240,width:200,height:24};
  await s.client.start();await s.client.smartNames();s.title.absoluteBoundingBox.y=820;
  await s.client.smartNames(true);assert.equal(s.calls.length,1);assert.match(s.state().error,/изменился/);
});
test('agent only receives the reviewed projection, uses temporary ids and maps reordered replies before selective write',async()=>{
  const s=scene();await s.client.start();await s.client.smartNames();
  assert.equal(s.state().status,'confirm');assert.equal(s.calls.length,1);assert.equal(s.calls[0].body,undefined);
  assert.match(s.calls[0].url,/screen-names\?context=1$/);
  const preview=s.state().draft.data;
  assert.deepEqual(preview.contextNames,['Перевод']);assert.equal(preview.screens.length,2);
  assert.deepEqual(preview.screens[0],{id:'s1',name:'Выбор получателя',kind:'unknown',width:390,height:844,actions:['Выбрать']});
  assert.equal(preview.screens[1].kind,'error');assert.doesNotMatch(JSON.stringify(preview),/99:|98765|Скрытый|Другое содержание|Личный макет/);
  s.client.scope(true);assert.equal(s.state().draft.data.screens.length,3);assert.ok(!('contextNames' in s.state().draft.data));
  s.client.back();assert.equal(s.state().status,'preview');assert.equal(s.calls.length,1);
  await s.client.smartNames();await s.client.smartNames(true);
  const post=s.calls.at(-1);assert.equal(post.headers['X-Front-Review'],'1');assert.equal(post.body.consent,true);
  assert.deepEqual(post.body.screens,preview.screens);assert.deepEqual(post.body.contextNames,preview.contextNames);
  assert.match(post.body.requestId,/^[a-f0-9]{32}$/);
  assert.equal(s.state().source,'agent');assert.equal(s.first.name,'Frame 98765');assert.equal(s.second.name,'');
  s.client.toggle(s.second.id);await s.client.apply();
  assert.equal(s.first.name,'Получатель перевода');assert.equal(s.second.name,'');assert.equal(s.kept.name,'Перевод');
  await s.client.undo();assert.equal(s.first.name,'Frame 98765');
});
test('valid names do not trigger agent requests on scan and all scope is explicitly reviewable',async()=>{
  const s=scene();s.page.selection=[s.kept];await s.client.start();assert.equal(s.state().status,'empty');assert.equal(s.calls.length,0);
  await s.client.smartNames();assert.equal(s.state().draft.all,true);assert.equal(s.calls.length,1);
  assert.equal(s.state().draft.problem,'');assert.deepEqual(s.state().draft.targets.map(t=>t.nodeId),[s.kept.id]);
  assert.equal(s.state().draft.visual,false);assert.ok(!s.messages.some(m=>m.operation==='frame-image'));
  await s.client.smartNames(true);assert.ok(!('contextNames' in s.calls.at(-1).body));assert.deepEqual(s.state().selected,[]);
});
// A tiny RGBA PNG. Browser coverage also checks distinct full previews through Proxy's PNG reader.
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNISUlJAQAD7QGR/D5o+AAAAABJRU5ErkJggg==','base64');
function visualScene(){
  const s=scene(true);
  s.exports=[];
  for(const n of [s.first,s.second,s.kept])n.exportAsync=async options=>{s.exports.push({id:n.id,options});return png;};
  return s;
}
function exportedFrame(){
  const s=visualScene();
  Object.assign(s.first,{name:'[D] ServicePage',layoutMode:'VERTICAL',width:1600,height:4243,
    exportSettings:[{format:'PNG',suffix:'',constraint:{type:'SCALE',value:1}}]});
  s.page.selection=[s.first];
  return s;
}
test('directly selected auto-layout with PNG export supports smart preview, explicit apply and undo',async()=>{
  const s=exportedFrame(),before=structuredClone(s.first.exportSettings);
  await s.client.start();
  assert.equal(s.state().status,'empty',s.state().error);assert.equal(s.calls.length,0);
  assert.deepEqual(s.state().snapshot.nodes.map(n=>n.nodeId),[s.first.id]);
  await s.client.smartNames();assert.equal(s.state().draft.problem,'');
  assert.equal(s.state().draft.data.images.length,1);assert.equal(s.exports[0].options.constraint.value,1600/4243);
  await s.client.smartNames(true);assert.equal(s.state().source,'agent');
  assert.doesNotMatch(JSON.stringify(s.calls.at(-1).body),/hasExports|exportSettings|ServicePage/);
  assert.deepEqual(s.state().selected,[]);s.client.toggle(s.first.id);
  await s.client.apply();assert.equal(s.state().result?.verified,true,s.state().error);
  assert.equal(s.first.name,'Получатель перевода');assert.deepEqual(s.first.exportSettings,before);
  await s.client.undo();assert.equal(s.state().status,'undone',s.state().error);
  assert.equal(s.first.name,'[D] ServicePage');assert.equal(s.first.layoutMode,'VERTICAL');
  assert.equal(s.inner.name,'Frame 123');assert.deepEqual(s.first.exportSettings,before);
});
test('section includes exported screens through groups, captures only target PNGs and keeps original export settings',async()=>{
  const s=exportedFrame();s.first.name='Frame 8';s.page.selection=[s.section];
  s.first.parent.exportSettings=[{format:'PDF'}];
  s.second.exportSettings=[{format:'SVG',suffix:'-asset'}];
  s.kept.exportSettings=[{format:'JPG'}];s.inner.exportSettings=[{format:'PNG'}];
  const nodes=[s.first,s.second,s.kept,s.inner,s.first.parent];
  const settings=structuredClone(nodes.map(n=>n.exportSettings));
  await s.client.start();
  assert.deepEqual(s.state().frames.map(f=>f.nodeId),[s.first.id,s.second.id,s.kept.id]);
  assert.deepEqual(s.state().selected,[s.first.id,s.second.id]);assert.equal(s.exports.length,0);
  await s.client.smartNames();
  assert.deepEqual(s.exports.map(e=>[e.id,e.options.format]),[[s.first.id,'PNG'],[s.second.id,'PNG']]);
  assert.deepEqual(s.state().draft.data.contextNames,[s.kept.name]);assert.equal(s.calls.length,1);
  await s.client.smartNames(true);
  assert.deepEqual(s.state().selected,[s.first.id,s.second.id]);
  assert.deepEqual(s.calls.at(-1).body.images.map(image=>image.id),['s1','s2']);
  await s.client.apply();assert.equal(s.state().result?.verified,true,s.state().error);
  assert.deepEqual(nodes.slice(0,4).map(n=>n.name),['Получатель перевода','Ошибка отправки','Перевод','Frame 123']);
  assert.deepEqual(nodes.map(n=>n.exportSettings),settings);
  await s.client.undo();assert.equal(s.state().status,'undone');
  assert.deepEqual(nodes.slice(0,4).map(n=>n.name),['Frame 8','','Перевод','Frame 123']);
  assert.deepEqual(nodes.map(n=>n.exportSettings),settings);
});
test('selecting a group includes exported frames in local and text-only flows without taking screenshots',async()=>{
  const s=exportedFrame();s.first.name='Frame 8';s.page.selection=[s.first.parent];
  s.reply((reply,body)=>body?reply:{...reply,visual:false});
  await s.client.start();assert.deepEqual(s.state().selected,[s.first.id]);
  await s.client.apply();assert.equal(s.first.name,'Выбор получателя');
  await s.client.undo();assert.equal(s.first.name,'Frame 8');
  await s.client.start();await s.client.smartNames();await s.client.smartNames(true);
  assert.equal(s.state().source,'agent');assert.equal(s.exports.length,0);assert.ok(!('images' in s.calls.at(-1).body));
});
test('export settings do not change recommendations, but changing them after review blocks stale writes',async()=>{
  const s=exportedFrame();s.first.name='Frame 8';s.page.selection.push(s.second);
  await s.client.start();assert.equal(s.state().plan.changes.length,2);
  assert.deepEqual(s.state().selected,[s.first.id,s.second.id]);
  await s.client.smartNames();await s.client.smartNames(true);
  assert.deepEqual(s.state().selected,[s.first.id,s.second.id]);
  s.first.exportSettings[0].constraint.value=2;
  await s.client.apply();assert.equal(s.state().status,'error');
  assert.equal(s.first.name,'Frame 8');assert.equal(s.second.name,'');
});
test('frames retain component, contract, port and visibility protection and layer mode still excludes exports',async()=>{
  const s=exportedFrame();
  for(const props of [{locked:true},{visible:false},{opacity:0},{name:'SLOT:header'},{getPluginDataKeys:()=>['mapping']},
    {componentPropertyReferences:{visible:'toggle'}},{type:'INSTANCE'},{type:'COMPONENT'},{type:'COMPONENT_SET'}]){
    const f=exportedFrame();Object.assign(f.first,props);await f.client.start();
    assert.equal(f.state().status,'error');assert.equal(f.state().snapshot,null);
  }
  for(const type of ['COMPONENT','INSTANCE','SLOT']){
    const f=exportedFrame();f.first.parent.type=type;await f.client.start();assert.equal(f.state().status,'error');
  }
  s.page.selection=[s.first];s.client.cancelView(false);
  s.bridge.accept({type:'layer-names-request',operation:'capture',schemaVersion:require('../src/skills/layer-names/protocol').SCHEMA,requestId:'layers',payload:{}});
  assert.ok(!s.messages.at(-1).result.nodes.some(n=>n.nodeId===s.first.id));
});
test('PNG version 2 uses precisely the reviewed targets after scope changes, only after consent',async()=>{
  const s=visualScene();await s.client.start();assert.equal(s.exports.length,0);
  await s.client.smartNames();
  assert.deepEqual(s.exports.map(e=>e.id),[s.first.id,s.second.id]);
  await s.client.scope(true);assert.equal(s.state().draft.data.images.length,3);
  await s.client.scope(false);
  const preview=s.state().draft.data;
  assert.equal(s.calls.length,1);assert.equal(s.calls[0].body,undefined);
  assert.deepEqual(preview.images,preview.screens.map(({id})=>({id,url:'data:image/png;base64,'+png.toString('base64')})));
  const count=s.exports.length;
  await s.client.smartNames(true);
  const body=s.calls.at(-1).body;
  assert.equal(body.version,2);assert.equal(body.consent,true);assert.deepEqual(body.images,preview.images);
  assert.deepEqual(body.contextNames,['Перевод']);assert.doesNotMatch(JSON.stringify(body),/99:|98765|Скрытый|Другое содержание/);
  assert.equal(s.exports.length,count);assert.equal(s.state().source,'agent');assert.equal(s.state().draft,null);
});
test('late export cannot overwrite text-only choice, POST is blocked during export',async()=>{
  const s=visualScene(),started=Promise.withResolvers(),release=Promise.withResolvers();
  s.first.exportAsync=()=>{started.resolve();return release.promise;};
  await s.client.start();const task=s.client.smartNames();await started.promise;
  assert.equal(s.state().loading,true);await s.client.smartNames(true);assert.equal(s.calls.length,1);
  await s.client.visual(false);release.resolve(png);await task;
  assert.ok(!s.state().draft.data.images);assert.equal(s.exports.length,0);
  await s.client.scope(true);await s.client.smartNames(true);
  assert.equal(s.calls.at(-1).body.version,1);assert.ok(!('images' in s.calls.at(-1).body));
});
test('partial, oversized or invalid images never silently downgrade to text',async()=>{
  for(const failure of [async()=>{throw Error('raw export');},async()=>new Uint8Array(8),async()=>Buffer.concat([png,Buffer.alloc(2*1024*1024)])]){
    const s=visualScene();s.second.exportAsync=failure;
    await s.client.start();await s.client.smartNames();await s.client.smartNames(true);
    assert.match(s.state().draft.problem,/PNG/);assert.equal(s.calls.length,1);assert.ok(!s.state().draft.data.images);
    await s.client.visual(false);await s.client.smartNames(true);assert.equal(s.calls.at(-1).body.version,1);
  }
});
test('exports are scaled within the Front Review budget and stale selections are rejected',async()=>{
  const s=visualScene(),options=[];s.first.height=3200;
  s.first.exportAsync=async o=>{options.push(o);return options.length===1?Buffer.concat([png,Buffer.alloc(2100000)]):png;};
  await s.client.start();await s.client.smartNames();
  assert.deepEqual(options[0],{format:'PNG',constraint:{type:'SCALE',value:0.5},useAbsoluteBounds:true});
  assert.ok(options[1].constraint.value<0.5);assert.equal(s.state().draft.data.images.length,2);
  s.page.selection=[s.kept];await s.client.smartNames(true);assert.equal(s.calls.length,1);assert.match(s.state().error,/Выделение/);
});
test('nested nodes cannot be exported and mid-export changes invalidate the preview',async()=>{
  const s=visualScene();await s.client.start();
  const {snapshotId,schemaVersion}=s.state().snapshot;
  s.inner.exportAsync=async()=>assert.fail('nested frame exported');
  s.bridge.accept({type:'layer-names-request',operation:'frame-image',schemaVersion,requestId:'nested',
    payload:{snapshotId,nodeId:s.inner.id,count:1}});
  await new Promise(r=>setImmediate(r));assert.match(s.messages.at(-1).error,/недоступен/);
  s.second.exportAsync=async()=>{s.first.locked=true;return png;};
  await s.client.smartNames();await s.client.smartNames(true);
  assert.ok(s.state().draft.problem);assert.equal(s.calls.length,1);
});
for(const change of [
  r=>r.revision++,r=>r.provider='claude',r=>r.model='new',r=>r.requestId='foreign',
  r=>r.result.names.pop(),r=>r.result.names[0].screenId='s1',r=>r.result.names[0].name='ПЕРЕВОД!',
  r=>r.result.names[0].name='Frame 1',r=>r.result.names[0].screenId='99:1'
])test('whole agent plan rejected for '+String(change),async()=>{
  const s=scene();await s.client.start();const plan=s.state().plan;
  await s.client.smartNames();s.reply(r=>{change(r);return r;});await s.client.smartNames(true);
  assert.equal(s.state().status,'preview');assert.ok(s.state().error);assert.equal(s.state().plan,plan);assert.equal(s.first.name,'Frame 98765');
});
test('no silent expansion on legacy proxy or disclosure of identifiers',async()=>{
  const s=scene();await s.client.start();s.reply(r=>({...r,contextNames:false}));await s.client.smartNames();
  assert.equal(s.state().status,'preview');assert.match(s.state().error,/версию/);
  s.kept.name='https://example.com';s.reply(r=>r);await s.client.start();await s.client.smartNames();
  assert.ok(s.state().draft.problem);await s.client.smartNames(true);assert.ok(s.calls.every(c=>!c.body));
});
test('stale before consent, while waiting, before apply and after a manual edit',async()=>{
  const s=scene();await s.client.start();await s.client.smartNames();s.title.characters='Другое';
  await s.client.smartNames(true);assert.equal(s.calls.length,1);assert.match(s.state().error,/изменился/);
  await s.client.start();await s.client.smartNames();s.reply(r=>{s.title.fontSize=72;return r;});await s.client.smartNames(true);
  assert.equal(s.state().source,'local');assert.match(s.state().error,/изменился/);
  await s.client.start();s.title.characters='Ещё одно';await s.client.apply();assert.equal(s.state().status,'error');assert.equal(s.first.name,'Frame 98765');
  await s.client.start();await s.client.apply();s.second.name='Вручную';await s.client.undo();assert.equal(s.second.name,'Вручную');
});
test('cancel ignores late replies, changed selection invalidates confirmation',async()=>{
  const s=scene();await s.client.start();await s.client.smartNames();
  const sent=Promise.withResolvers(),release=Promise.withResolvers();
  s.reply(async r=>{sent.resolve();await release.promise;return r;});
  const task=s.client.smartNames(true);await sent.promise;await s.client.cancel();release.resolve();await task;
  assert.equal(s.calls.at(-1).signal.aborted,true);assert.equal(s.state().source,'local');assert.equal(s.state().status,'preview');
  await s.client.smartNames();s.client.selection({pageId:s.page.id,id:'elsewhere',valid:true});await s.client.smartNames(true);
  assert.equal(s.state().status,'error');assert.equal(s.calls.filter(c=>c.body).length,1);
});
