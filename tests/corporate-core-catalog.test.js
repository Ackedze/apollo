'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {data,legacyKey,targetKey}=require('./fixtures/v3-audit-compact-index.cjs');
const {compare}=require('../scripts/check-corporate-core.cjs');

function catalog(edit) {
  const payload=structuredClone(data.payload);
  const rows=payload.components.rows;
  const source=rows[legacyKey].componentKey, target=rows[targetKey].componentKey;
  rows[source].status='scheduled';
  edit?.(rows,source,target);
  return JSON.stringify({schema:data.schema,dataId:createHash('sha256').update(JSON.stringify(payload)).digest('hex'),payload});
}
test('Corporate package compares the actual reader, including deleted and conflicting rows',async()=>{
  const original=catalog();
  const same=await compare(original,original,[]);
  assert.equal(same.candidate.counts.direct,1);
  assert.deepEqual(same.changes,[]);
  assert.deepEqual(same.candidate.issues,[]);
  for(const [field,edit] of [
    ['removed',rows=>delete rows[targetKey]],
    ['conflict',rows=>{rows[targetKey]={type:'ambiguous'};}],
    ['role',(rows,s,t)=>{rows[t].role='part';}],
    ['channels',(rows,s,t)=>{rows[t].platforms=['MobileWeb'];}],
    ['status',(rows,s,t)=>{rows[t].status='deprecated';}],
    ['added',(rows,s)=>{rows.new={type:'variant',name:'Size=72',componentKey:s};}],
  ]){
    const r=await compare(original,catalog(edit),[]);
    assert(r.changes.some(c=>c.fields.includes(field)),field);
    if (field==='conflict') assert.equal(r.candidate.counts.ambiguous,1);
    if(field!=='role')assert(r.candidate.issues.length>0,field);
  }
  await assert.rejects(compare(original,original.replace('Size=40','Size=32'),[]),/AUDIT_ATHENA_INDEX_INVALID/);
});
test('Corporate report records equally ranked options without auto-selecting a style',async()=>{
  const file=catalog((rows,s,t)=>{
    Object.assign(rows[s],{library:'Web _ Core',name:'[D][Corporate] FilterTag'});
    Object.assign(rows[t],{library:'Web _ Core',name:'[D] FilterTag_Muted'});
    rows.other={type:'variant',componentKey:s,name:'Size=40, View=Outlined'};
    rows[targetKey].name='Size=40, Chevron=True';
    rows.tie={type:'variant',componentKey:t,name:'Size=40, ClearButton=True'};
  });
  const {candidate}=await compare(file,file,[]);
  assert.equal(candidate.counts.manual,1);
  assert.equal(candidate.ties.length,1);
  assert.deepEqual(candidate.ties[0].keys.sort(),[targetKey,'tie'].sort());
});
