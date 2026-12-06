'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createProductStatisticsBridge,ENDPOINT}=require('../src/product-statistics/native');
const automatic=require('../src/product-statistics/public-connection.json');
const {createProductStatisticsClient}=require('../src/product-statistics/client');
const p=require('../src/product-statistics/protocol');
const {designOutcome}=require('../src/product-statistics/findings');
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
function harness(request,maxRecords=1024){
 const records=new Map(),calls=[];let client;
 const storage={keysAsync:async()=>[...records.keys()],getAsync:async k=>records.get(k),setAsync:async(k,v)=>records.set(k,v),deleteAsync:async k=>records.delete(k)};
 const api={fileKey:'synthetic',root:{name:'Synthetic'},currentPage:{id:'1:2'},currentUser:{id:'synthetic-user',name:'Fixture'}};
 const hash=e=>crypto.createHash('sha256').update(p.canonical(e)).digest('hex');
 const bridge=createProductStatisticsBridge({api,storage,hash,maxRecords,post:m=>client.accept(m)});
 client=createProductStatisticsClient({send:m=>bridge.accept(m),pluginVersion:'test',retryMs:100000,request:async(url,options)=>{calls.push(url);assert.equal(options.headers.Authorization,'Bearer '+automatic.token);return request(JSON.parse(options.body),hash);}});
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
