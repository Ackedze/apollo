const test=require('node:test'),assert=require('node:assert/strict');
const {footerFixture}=require('./footer-fixture.cjs');
const {createGlassurBridge}=require('../../src/skills/glassur/native');
const {createLiquidGlassPatternEvaluator}=require('../../src/skills/shared/liquid-glass-patterns');
const {createGlassyMigration}=require('../../src/skills/glassur/migration');
const planning=require('../../src/skills/glassur/recipe-helpers');
test('native scan and review prepare and migrate the same footer pattern from Proxy, preserving content and using BlueTint Dark',async()=>{
 const f=footerFixture(),messages=[];let sequence=0;
 const bridge=createGlassurBridge({api:f.api,readRegistry:async()=>f.registry,readReview:async()=>({registry:f.registry,roots:[f.root],candidates:[{id:f.root.id,key:null}]}),post:m=>messages.push(m)});
 bridge.accept({type:'glassur-context',schemaVersion:'apollo.glassur.v1',revision:1,context:{channelId:'b2b',pickerLabel:'iOS'}});
 const command=async operation=>{bridge.accept({type:'glassur-request',schemaVersion:'apollo.glassur.v1',revision:1,requestId:'glassur-footer-'+(++sequence),operation,payload:{runId:'accepted'}});for(let i=0;i<500&&bridge.busy();i++)await new Promise(r=>setImmediate(r));assert.equal(bridge.busy(),false);const reply=messages.filter(m=>m.type==='glassur-result').at(-1);assert.equal(reply.error,null);return messages.filter(m=>m.event?.rows).at(-1).event;};
 const scanned=await command('scan');assert.equal(scanned.rows.length,1);assert.equal(scanned.rows[0].source.family,'blur-footers');assert.equal(scanned.rows[0].executable,true);
 const review=await command('review');assert.deepEqual(review.rows.map(r=>r.id),['footer']);
 const done=await command('replace');assert.equal(done.replaced,1);assert.equal(done.failed,0);assert.deepEqual(f.root.children,[f.button]);assert.equal(f.root.fills[0].color.r,28/255);assert.equal(f.root.fills[0].opacity,.9);assert.equal(f.root.effects[0].radius,50);assert.equal(f.root.paddingBottom,0);
 assert.equal((await createLiquidGlassPatternEvaluator(f.api,f.registry).identify(f.root)).status,'current');assert.equal((await command('scan')).rows.length,0);
});
test('structural edits made after the footer preview block a later write',async()=>{
 const f=footerFixture(),engine=createGlassyMigration(f.api,f.catalog,()=>assert.fail('No component import'),planning),source=f.catalog.patterns[0].source;
 const audit=await engine.audit(f.root,source);f.root.children=[];await assert.rejects(engine.execute(f.root,source,audit,audit.targetKey),e=>e.code==='source-changed');assert.deepEqual(f.root.fills,[]);
});
test('pattern matching and recipes are absent when Proxy has no declared footer pattern',async()=>{
 const f=footerFixture(),registry=structuredClone(f.registry);delete registry.migration.catalog.patterns;
 assert.equal(await createLiquidGlassPatternEvaluator(f.api,registry).identify(f.root),null);
});

test('footer Light preview can execute after a Dark switch without changing its content',async()=>{
 const f=footerFixture(),get=f.api.variables.getVariableCollectionByIdAsync;
 f.api.variables.getVariableCollectionByIdAsync=async id=>{const c=await get(id);return c?Object.assign({},c,{modes:[{modeId:'dark',name:'BlueTint Dark'},{modeId:'light',name:'BlueTint Light'}]}):null;};
 const engine=createGlassyMigration(f.api,f.catalog,()=>assert.fail('No component import'),planning),source=f.catalog.patterns[0].source;
 f.root.explicitVariableModes.legacy='light';const audit=await engine.audit(f.root,source);assert.equal(audit.state.mode,'Light');f.root.explicitVariableModes.legacy='dark';await engine.execute(f.root,source,audit,audit.targetKey);assert.equal(f.root.fills[0].opacity,.9);assert.deepEqual(f.root.children,[f.button]);
});
