'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const { createDesignCheckController, askSources } = require('../../src/design-check/controller');
const { createProductStatisticsClient } = require('../../src/product-statistics/client');
const { createProductStatisticsBridge } = require('../../src/product-statistics/native');
const p = require('../../src/product-statistics/protocol');
const tick = () => new Promise(resolve => setTimeout(resolve, 10));

test('one immutable rating and the current final answer use the existing operation identity and durable queue', async t => {
  const records = new Map(), received = [], api = { fileKey:'synthetic', root:{ name:'Synthetic' }, currentPage:{ id:'1:2' }, currentUser:{ id:'fixture', name:'Synthetic' } };
  let client, offline = true;
  const hash = e => crypto.createHash('sha256').update(p.canonical(e)).digest('hex');
  const bridge = createProductStatisticsBridge({ api, storage:{ keysAsync:async()=>[...records.keys()], getAsync:async key=>records.get(key), setAsync:async(key,value)=>records.set(key,value), deleteAsync:async key=>records.delete(key) }, hash, post:message=>client.accept(message) });
  client = createProductStatisticsClient({ send:message=>bridge.accept(message), retryMs:100000, request:async(_url,options)=>{
    if (offline) throw Error('synthetic offline'); const event=JSON.parse(options.body); received.push(event);
    return Response.json({ accepted:true,state:'database-saved',event_id:event.payload.event_id,event_hash:hash(event) });
  } }); t.after(()=>client.close());
  const answer = 'Synthetic final answer 🙂\n\n[Source](https://example.invalid/guide)';
  const controller = createDesignCheckController({ dialogue:{ send:async()=>({text:answer}) }, onChatOperation:(platform,question)=>{
    const activity = client.begin('ask','ask',{platform,ask:{question}});
    return { id:activity.id, feedback:choice=>activity.feedback(choice), action:(kind,url)=>activity.action(kind,url), finish:(status,facts)=>activity.finish(status,{},[],null,facts) };
  } }); t.after(()=>controller.destroy());
  await controller.sendChat('Synthetic question');
  const id = controller.getState().chat.messages.find(m=>m.role==='assistant').requestId;
  assert.equal(controller.rateAnswer(id,'up'),true);
  assert.equal(controller.rateAnswer(id,'down'),false); assert.equal(controller.rateAnswer(id,'up'),false);
  api.currentPage.id='9:9';
  assert.equal(controller.recordAnswerAction(id,'copy'),true);
  assert.equal(controller.recordAnswerAction(id,'source','https://example.invalid/guide'),true);
  assert.equal(controller.recordAnswerAction(id,'source','https://example.invalid/forged'),false);
  for(let i=0;i<12;i++) await tick();
  const events = [...records.values()].filter(p.valid);
  assert.equal(events.length,6); assert.equal(events.filter(e=>e.payload.event_type==='ask.feedback').length,1);
  assert.equal(events.find(e=>e.payload.event_type==='ask.feedback').payload.ask.reaction,'up');
  assert.ok(events.every(e=>e.page_id==='1:2'));
  const terminal = events.find(e=>e.payload.event_type==='operation.finished');
  assert.equal(terminal.payload.ask.answer_id,terminal.payload.operation_id); assert.equal(terminal.payload.ask.outcome,'unknown');
  assert.equal(terminal.payload.ask.question,'Synthetic question'); assert.equal(terminal.payload.ask.answer_parts,1);
  assert.equal(terminal.payload.ask.answer_text,undefined);
  assert.equal(events.find(e=>e.payload.event_type==='ask.answer').payload.ask.text,answer);
  offline=false; await client.flush(); for(let i=0;i<10;i++) await tick();
  assert.equal([...records.values()].filter(p.valid).length,0);
  assert.equal(new Set(received.map(e=>e.payload.event_id)).size,6);
  controller.setContext('new-page'); assert.equal(controller.rateAnswer(id,'down'),false);
});

test('ratings are per answer, and resetting context or technical failure cannot rate another answer', async () => {
  const ratings=[];
  const controller=createDesignCheckController({ dialogue:{send:async()=>({text:'Synthetic answer'})},onChatOperation:()=>({id:crypto.randomUUID(),finish(){},feedback:value=>{ratings.push(value);return true;}}) });
  try {
    await controller.sendChat('One'); await controller.sendChat('Two');
    const answers=controller.getState().chat.messages.filter(m=>m.role==='assistant');
    assert.equal(controller.rateAnswer(answers[0].requestId,'down'),true); assert.equal(controller.rateAnswer(answers[1].requestId,'up'),true);
    assert.equal(controller.rateAnswer('unknown','up'),false); assert.equal(controller.rateAnswer(answers[0].requestId,null),false);
    assert.deepEqual(ratings,['down','up']);
  } finally {controller.destroy();}
});

test('error types remain distinct; text cannot manufacture a not_found or partial outcome', async () => {
  for(const [code,name,expected] of [['APOLLO_EMPTY_ANSWER','Error','empty'],['APOLLO_AGENT_BUSY','Error','busy'],['ETIMEDOUT','Error','timeout'],['other','Error','error']]) {
    let facts;
    const controller=createDesignCheckController({dialogue:{send:async()=>{throw Object.assign(Error('synthetic'),{code,name});}},onChatOperation:()=>({finish(_status,value){facts=value;}})});
    await controller.sendChat('Synthetic'); assert.equal(facts.outcome,expected); assert.equal(facts.answer_id,null); controller.destroy();
  }
  let facts;
  const controller=createDesignCheckController({dialogue:{send:async()=>({text:'Не нашёл ответа. Частичный результат.'})},onChatOperation:()=>({id:crypto.randomUUID(),finish(_status,value){facts=value;}})});
  await controller.sendChat('Synthetic'); assert.equal(facts.outcome,'unknown'); assert.ok(facts.answer_id); controller.destroy();
});

test('source extraction reuses the Markdown grammar, ignores code and unsafe URLs, and labels actual ABM help', () => {
  const text='[Source](https://example.invalid/a) **[Again](https://example.invalid/a)**\n\n```\nhttps://example.invalid/code\n```\n\n[Bad](javascript:bad)\n\n[«DS ABM :: Скорая помощь по дизайну»](https://xlink.achat.best/join/chat/synthetic)';
  const result=askSources(text); assert.equal(result.sources.length,2); assert.equal(result.sources_complete,true);
  assert.equal(result.sources[1].kind,'help'); assert.ok(!JSON.stringify(result).includes('/code'));
  const long=askSources(Array.from({length:40},(_,i)=>`[S${i}](https://example.invalid/${i})`).join('\n\n'));
  assert.equal(long.sources.length,32); assert.equal(long.sources_complete,false);
});

test('protocol accepts legacy envelopes and rejects mutable/excess Ask data or mismatched answer identity', () => {
  const id=crypto.randomUUID(), base={figma_file_key:null,figma_file_name:null,page_id:null,user_id:null,user_name:null,payload:{schema_version:1,event_id:crypto.randomUUID(),operation_id:id,parent_operation_id:null,feature:'ask',feature_id:'ask',skill_version:null,plugin_version:null,proxy_version:null,data_version:null,event_type:'ask.feedback',source:'plugin',operation:'ask',status:'completed',started_at:'2026-12-14T09:00:00Z',occurred_at:'2026-12-14T09:00:00Z',duration_ms:null,platform:'iOS',is_test:true,metrics:{},batch_index:null,findings:[],ask:{schema_version:1,kind:'feedback',answer_id:id,reaction:'up'}}};
  assert.equal(p.valid(base),true);
  assert.equal(p.valid({...base,payload:{...base.payload,ask:{...base.payload.ask,reaction:null}}}),false);
  assert.equal(p.valid({...base,payload:{...base.payload,ask:{...base.payload.ask,answer_id:crypto.randomUUID()}}}),false);
  assert.equal(p.valid({...base,payload:{...base.payload,ask:{...base.payload.ask,answer:'private full answer'}}}),false);
  const legacy={...base,payload:{...base.payload,event_type:'operation.finished'}};delete legacy.payload.ask;assert.equal(p.valid(legacy),true);
});


function bodyHarness(t, { maxRecords = 1024 } = {}) {
  const records = new Map(), received = [], puts = [];
  const api = { fileKey:'synthetic', root:{name:'Synthetic'}, currentPage:{id:'1:2'}, currentUser:{id:'fixture',name:'Synthetic'} };
  const hash = e => crypto.createHash('sha256').update(p.canonical(e)).digest('hex');
  let client, offline = true;
  const bridge = createProductStatisticsBridge({api,hash,maxRecords,storage:{keysAsync:async()=>[...records.keys()],getAsync:async k=>records.get(k),setAsync:async(k,v)=>records.set(k,v),deleteAsync:async k=>records.delete(k)},post:m=>client.accept(m)});
  client=createProductStatisticsClient({retryMs:100000,send:m=>{if(m.operation==='put')puts.push(m.event);bridge.accept(m);},request:async(_url,options)=>{
    if(offline)throw Error('Synthetic offline');const e=JSON.parse(options.body);received.push(e);return Response.json({accepted:true,state:'database-saved',event_id:e.payload.event_id,event_hash:hash(e)});
  }});
  t.after(()=>client.close());
  return {client,api,records,received,puts,online(){offline=false;}};
}

test('a long Unicode/LF final answer survives offline queue pressure exactly; parts do not contain previous dialogue',async t=>{
  const h=bodyHarness(t,{maxRecords:3});
  const answer=('Синтетический финал 🙂\nСтрока два\n\n').repeat(2200);
  let turn=0;
  const controller=createDesignCheckController({dialogue:{send:async()=>({text:++turn===1?'Previous-answer-only':answer})},onChatOperation:(_platform,question)=>{
    const a=h.client.begin('ask','ask',{ask:{question}});return {id:a.id,finish:(status,facts)=>a.finish(status,{},[],null,facts)};
  }});t.after(()=>controller.destroy());
  await controller.sendChat('Previous question');for(let i=0;i<3;i++)await tick();
  h.online();await h.client.flush();for(let i=0;i<3;i++)await tick();
  h.received.length=0;
  await controller.sendChat('Current question');for(let i=0;i<5;i++)await tick();await h.client.flush();
  for(let i=0;i<5;i++)await tick();await h.client.flush();
  const terminal=h.received.find(e=>e.payload.event_type==='operation.finished');assert.ok(terminal);
  const parts=h.received.filter(e=>e.payload.event_type==='ask.answer').sort((a,b)=>a.payload.ask.part_index-b.payload.ask.part_index);
  assert.equal(parts.length,terminal.payload.ask.answer_parts);assert.ok(parts.length>1);
  assert.equal(crypto.createHash('sha256').update(parts.map(e=>e.payload.ask.text).join('')).digest('hex'),crypto.createHash('sha256').update(answer).digest('hex'));
  assert.ok(h.received.every(p.valid));assert.ok(parts.every(e=>p.byteSize(e)<=p.MAX_BYTES&&e.page_id==='1:2'));
  assert.equal(JSON.stringify(h.received).includes('Previous-answer-only'),false);
  if(process.env.APOLLO_ASK_QA_EVENTS)require('node:fs').writeFileSync(process.env.APOLLO_ASK_QA_EVENTS,JSON.stringify(h.received));
});

test('oversized and invalid body admission preserve the terminal and answer identity without truncating',async t=>{
  for(const text of ['x'.repeat(2097152),'invalid\u0000text','invalid\ud800']){
    const h=bodyHarness(t);const a=h.client.begin('ask','ask',{ask:{question:'Synthetic limit'}});
    a.finish('completed',{},[],null,{answer_id:a.id,answer_text:text,outcome:'unknown'});
    for(let i=0;i<4;i++)await tick();await h.client.flush();
    const terminal=[...h.records.values()].find(e=>e.payload.event_type==='operation.finished');
    assert.ok(terminal);assert.equal(terminal.payload.ask.answer_id,a.id);assert.equal(terminal.payload.ask.answer_parts,0);
    assert.equal([...h.records.values()].some(e=>e.payload.event_type==='ask.answer'),false);
    assert.ok([...h.records.values()].every(p.valid));
  }
  assert.deepEqual(p.splitAnswer('e\u0301🙂\r\n'),['e\u0301🙂\r\n']);
});

test('a nearly full native queue keeps terminal first and retries the remaining body after connectivity returns',async t=>{
  const h=bodyHarness(t,{maxRecords:3}),text='Я🙂\n'.repeat(10000);
  const a=h.client.begin('ask','ask',{ask:{question:'Queue pressure'}});
  a.finish('completed',{},[],null,{answer_id:a.id,answer_text:text,outcome:'unknown'});
  for(let i=0;i<5;i++)await tick();await h.client.flush();
  assert.ok([...h.records.values()].some(e=>e.payload.event_type==='operation.finished'));
  assert.ok(h.client.getState().unsaved>0);assert.equal(h.client.getState().error,'STATISTICS_QUEUE_FULL');
  h.online();await h.client.flush();for(let i=0;i<5;i++)await tick();await h.client.flush();
  const parts=h.received.filter(e=>e.payload.event_type==='ask.answer').sort((a,b)=>a.payload.ask.part_index-b.payload.ask.part_index);
  assert.equal(parts.map(e=>e.payload.ask.text).join(''),text);assert.equal(h.client.getState().unsaved,0);
  assert.equal(h.received.filter(e=>e.payload.event_type==='operation.finished').length,1);
});

test('memory-pressure admission reserves the terminal slot instead of silently dropping body parts',async t=>{
  let client,blocked=true;const saved=[];
  const context={figma_file_key:null,figma_file_name:null,page_id:null,user_id:null,user_name:null};
  client=createProductStatisticsClient({retryMs:100000,send:m=>queueMicrotask(()=>{
    const reply={type:'product-statistics-response',requestId:m.requestId,operation:m.operation};
    if(m.operation==='context')reply.result=context;
    else if(m.operation==='pending')reply.result={events:[],hashes:[],count:saved.length,unreadable:0,connection:null};
    else if(blocked)reply.error='STATISTICS_QUEUE_FULL';
    else {saved.push(m.event);reply.result={event_id:m.event.payload.event_id};}
    client.accept(reply);
  })});t.after(()=>client.close());
  for(let i=0;i<500;i++)client.begin('reglyph','scan').finish('completed');
  for(let i=0;i<3;i++)await tick();await client.flush();assert.equal(client.getState().unsaved,1000);
  const a=client.begin('ask','ask',{ask:{question:'Memory pressure'}});
  a.finish('completed',{},[],null,{answer_id:a.id,answer_text:'x'.repeat(360000),outcome:'unknown'});
  for(let i=0;i<3;i++)await tick();await client.flush();
  assert.equal(client.getState().unsaved,1002);blocked=false;await client.flush();
  const terminal=saved.find(e=>e.payload.operation_id===a.id&&e.payload.event_type==='operation.finished');
  assert.equal(terminal.payload.ask.answer_parts,0);assert.ok(saved.every(p.valid));
  assert.equal(saved.some(e=>e.payload.event_type==='ask.answer'),false);assert.equal(client.getState().unsaved,0);
});
