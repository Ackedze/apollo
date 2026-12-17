'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createProductStatisticsBridge,ENDPOINT}=require('../src/product-statistics/native');
const automatic=require('../src/product-statistics/public-connection.json');
const {createProductStatisticsClient}=require('../src/product-statistics/client');
const p=require('../src/product-statistics/protocol');
const {designOutcome}=require('../src/product-statistics/findings');
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
function harness(request,maxRecords=1024,alfaRequest){
 const records=new Map(),calls=[];let client;
 const storage={keysAsync:async()=>[...records.keys()],getAsync:async k=>records.get(k),setAsync:async(k,v)=>records.set(k,v),deleteAsync:async k=>records.delete(k)};
 const api={fileKey:'synthetic',root:{name:'Synthetic'},currentPage:{id:'1:2'},currentUser:{id:'synthetic-user',name:'Fixture'}};
 const hash=e=>crypto.createHash('sha256').update(p.canonical(e)).digest('hex');
 const bridge=createProductStatisticsBridge({api,storage,hash,maxRecords,post:m=>client.accept(m)});
 client=createProductStatisticsClient({send:m=>bridge.accept(m),pluginVersion:'test',readProxyVersion:()=> '1.4.62',retryMs:100000,request:async(url,options)=>{calls.push(url);if(url!==ENDPOINT)return alfaRequest(url,options);assert.equal(options.headers.Authorization,'Bearer '+automatic.token);return request(JSON.parse(options.body),hash);}});
 return {client,records,api,calls};
}
test('direct delivery keeps operation identity/context and deletes only after durable matching receipt',async()=>{
 let offline=true;const h=harness(async(e,hash)=>{if(offline)throw Error('offline');return Response.json({accepted:true,state:'database-saved',event_id:e.payload.event_id,event_hash:hash(e)});});
 try{
  const a=h.client.begin('design-check','check');await tick();h.api.currentPage.id='9:9';a.finish('completed',{violations:1});
  for(let i=0;i<10;i++)await tick();
  assert.ok(h.calls.length>0);assert.equal(h.records.size,2);
  const saved=[...h.records.values()].filter(p.valid);assert.equal(saved.length,2);assert.equal(saved[0].page_id,'1:2');assert.equal(saved[1].payload.operation_id,a.id);
  assert.equal(h.client.diagnostics().connected,true);assert.ok(h.client.diagnostics().queued>0);
  offline=false;await h.client.flush();for(let i=0;i<10;i++)await tick();
  assert.equal([...h.records.values()].filter(p.valid).length,0);assert.ok(h.calls.every(url=>url===ENDPOINT));
 }finally{h.client.close();}
});
test('wrong receipts and corrupt stored rows retain evidence without blocking valid rows',async()=>{
 const h=harness(async e=>Response.json({accepted:true,state:'database-saved',event_id:e.payload.event_id,event_hash:'bad'}));
 try{
  h.records.set('apollo.product-statistics.v1:corrupt',{private:'unreadable'});
  const a=h.client.begin('reglyph','scan');a.finish('cancelled');for(let i=0;i<10;i++)await tick();
  assert.equal([...h.records.values()].filter(p.valid).length,2);assert.equal(h.client.diagnostics().unreadable,1);assert.equal(h.client.diagnostics().error,'STATISTICS_RECEIPT_INVALID');
 }finally{h.client.close();}
});
test('automatic delivery retains queued events when the server rejects the public key or quota',async()=>{
 for(const [status,code] of [[401,'STATISTICS_TOKEN_REJECTED'],[429,'STATISTICS_QUOTA']]){
  const h=harness(async()=>Response.json({error:'synthetic refusal'},{status}));
  try{
   h.client.begin('reglyph','scan').finish('completed');for(let i=0;i<10;i++)await tick();
   assert.equal([...h.records.values()].filter(p.valid).length,2);assert.equal(h.client.diagnostics().error,code);assert.equal(h.client.diagnostics().lastSentAt,null);
  }finally{h.client.close();}
 }
});
test('large findings are batched; failed/cancelled operations remain valid and bounded',async()=>{
 const h=harness(async()=>{throw Error();});
 try{
  const a=h.client.begin('ux-writer-v2','check'),findings=Array.from({length:240},(_,i)=>({finding_id:'f'+i,node_id:'1:'+i,component_key:null,component_name:null,category:'texts',property:null,rule_id:'fixture-rule',classification:'violation',severity:'error',reason_code:'fixture'}));
  a.finish('partial',{violations:240},findings);for(let i=0;i<15;i++)await tick();
  const events=[...h.records.values()].filter(p.valid);assert.equal(events.length,5);assert.equal(events.filter(e=>e.payload.event_type==='findings.batch').flatMap(e=>e.payload.findings).length,240);
  assert.equal(events.find(e=>e.payload.event_type==='operation.finished').payload.metrics.detail_batches,3);
 }finally{h.client.close();}
});
test('telemetry uses accepted rule classifications and excludes canvas text and values',()=>{
 const out=designOutcome({visibleViews:{changes:[{id:'host',componentKey:'button',diffs:[{nodeId:'child',details:{property:'fill',actual:{value:'private'}},assessment:{verdict:'violation',ruleId:'r1',reasonCode:'forbidden-override',message:'private'}},{nodeId:'child',details:{property:'layout.width'},assessment:{verdict:'unknown',reasonCode:'missing-reference'}},{nodeId:'allowed',assessment:{verdict:'allowed',reasonCode:'content-slot'}}]}]}},{});
 assert.equal(out.findings.find(f=>f.property==='fill').classification,'violation');assert.equal(out.findings.find(f=>f.property==='layout.width').classification,'unknown');assert.ok(out.findings.some(f=>f.classification==='allowed'));assert.equal(JSON.stringify(out).includes('private'),false);
});
test('Ask records accepted completion while a broken observer cannot break the answer',async()=>{
 const {createDesignCheckController}=require('../src/design-check/controller');const outcomes=[];
 const controller=createDesignCheckController({dialogue:{status:async()=>({available:true,busy:false}),send:async()=>({text:'Synthetic answer'})},onChatOperation:platform=>({finish:status=>outcomes.push({platform,status})})});
 assert.equal(await controller.sendChat('Synthetic question'),true);assert.equal(outcomes[0].status,'completed');
 const broken=createDesignCheckController({dialogue:{send:async()=>({text:'Synthetic answer'})},onChatOperation:()=>{throw Error('observer');}});
 assert.equal(await broken.sendChat('Synthetic question'),true);
});

test('one completion preserves identity across Playground and Alfa Hub PROD with a legacy DEV key',async()=>{
 const playground=[],hub=[];
 const h=harness(async(event,hash)=>{
  playground.push(event);
  return Response.json({accepted:true,state:'database-saved',event_id:event.payload.event_id,event_hash:hash(event)});
 },1024,async(url,options)=>{
  hub.push({url,auth:options.headers.Authorization,event:JSON.parse(options.body)});
  return Response.json({success:true});
 });
 try {
  h.records.set('apollo.alfa-hub.keys',{dev:'fake-dev',prod:'fake-prod'});
  assert.deepEqual(await h.client.readAlfaKeys(),{prod:'fake-prod'});
  await assert.rejects(h.client.saveAlfaKeys({prod:'broken token'}),/ALFA_KEYS_INVALID/);
  const run=h.client.begin('ux-writer-v2','check');
  h.api.currentPage.id='9:9';
  run.finish('completed',{},[],'2.1.0');
  run.finish('completed');
  for(let i=0;i<10;i++)await tick();
  assert.equal(hub.length,1);
  assert.equal(hub[0].url,'https://alfa-hub.ru/api/v1/figma/apollo/stats');
  assert.deepEqual(hub.map(row=>row.auth),['Bearer fake-prod']);
  const final=playground.find(e=>e.payload.event_type==='operation.finished');
  assert.equal(final.page_id,'1:2');
  for(const row of hub){
   assert.equal(row.event.payload.event_id,final.payload.event_id);
   assert.equal(row.event.payload.skill_version,'2.1.0');
   assert.equal(row.event.payload.proxy_version,'1.4.62');
   assert.equal(row.event.page_id,'1:2');
   assert.equal(Object.hasOwn(row.event.payload,'findings'),false);
  }
  assert.deepEqual(h.client.getState().alfaHub,{prod:'sent'});
  await h.client.saveAlfaKeys({prod:'fake-prod'});
  h.client.begin('text-reviewer','create').finish('completed');
  h.client.begin('ux-writer-v2','check').finish('partial');
  h.client.begin('ux-writer-v2','check').finish('failed');
  h.client.begin('task-passport','create').finish('completed');
  h.client.begin('task-passport','create').finish('cancelled');
  for(let i=0;i<10;i++)await tick();
  assert.deepEqual(hub.slice(1).map(row=>row.event.payload.skill_id).sort(),['task-passport','text-reviewer','ux-writer-v2']);
  assert.equal(hub.slice(1).find(row=>row.event.payload.skill_id==='ux-writer-v2').event.payload.status,'partial');
  assert.ok(hub.slice(1).every(row=>row.auth==='Bearer fake-prod'));
  const reviewer=hub.find(row=>row.event.payload.skill_id==='text-reviewer');
  assert.ok(playground.some(event=>event.payload.feature_id==='text-reviewer' &&
    event.payload.event_id===reviewer.event.payload.event_id));
 } finally { h.client.close(); }
});

const {deliverAlfaHub,alfaHubStatus}=require('../src/product-statistics/alfa-hub');
const hubDiagnosticEvent={figma_file_key:'fixture',figma_file_name:'Synthetic',page_id:'1:2',user_id:'fixture',user_name:'Fixture',payload:{event_id:'fixture-event',feature_id:'ux-writer-v2',status:'partial',skill_version:'test',plugin_version:'test',proxy_version:'test',started_at:'2026-12-08T00:00:00Z',duration_ms:1}};
test('isolates PROD diagnostics and never exposes response content or tokens',async t=>{
 const cases=[
  ['sent',()=>Response.json({success:true})],
  ['key-rejected',()=>new Response('private error',{status:401})],
  ['key-rejected',()=>new Response('private error',{status:403})],
  ['http-422',()=>new Response('private error',{status:422})],
  ['http-503',()=>new Response('private error',{status:503})],
  ['unconfirmed-200',()=>Response.json({success:false,error:'private error'})],
  ['unconfirmed-201',()=>Response.json({accepted:true},{status:201})],
  ['invalid-response-200',()=>new Response('private error')],
  ['network-error',()=>{throw Error('private error and fixture-prod-token')}],
  ['timeout',()=>new Promise(()=>{})],
  ['timeout',()=>({status:200,ok:true,json:()=>new Promise(()=>{})})]
 ];
 for(const [expected,respond]of cases)await t.test(expected,async()=>{
  const result=await deliverAlfaHub(hubDiagnosticEvent,{dev:'fixture-dev-token',prod:'fixture-prod-token'},async(url,options)=>{
   assert.equal(JSON.parse(options.body).payload.event_id,hubDiagnosticEvent.payload.event_id);
   assert.equal(options.redirect,'error');
   assert.equal(url,'https://alfa-hub.ru/api/v1/figma/apollo/stats');
   return respond();
  },20);
  assert.deepEqual(result,{prod:expected});
  const visible=JSON.stringify(result)+alfaHubStatus(result.prod);
  assert.equal(/private error|fixture-prod-token/.test(visible),false);
 });
});
test('distinguishes HTTP, transport and unconfirmed receipt in visible copy',()=>{
 assert.equal(alfaHubStatus('http-503'),'ошибка сервера (HTTP 503)');
 assert.equal(alfaHubStatus('http-422'),'запрос отклонён (HTTP 422)');
 assert.equal(alfaHubStatus('unconfirmed-200'),'сохранение не подтверждено (HTTP 200)');
 assert.equal(alfaHubStatus('invalid-response-200'),'некорректный ответ сервера (HTTP 200)');
 for(const code of ['timeout','network-error','failed','unknown'])assert.match(alfaHubStatus(code),/не подтверждено/);
});

test('logs the actual Alfa Hub status and receipt without echoed credentials',async t=>{
 const log=t.mock.method(console,'info',()=>{});
 const result=await deliverAlfaHub(hubDiagnosticEvent,{prod:'synthetic-secret'},
  async()=>Response.json({success:false,data:null,msg:'Rejected synthetic-secret',debug:'private'}, {status:422}),100);
 assert.equal(result.prod,'http-422');
 const line=log.mock.calls[0].arguments[0];
 assert.match(line,/"http_status":422/);
 assert.match(line,/"msg":"Rejected \[скрыто\]"/);
 assert.doesNotMatch(line,/synthetic-secret|private/);
});
