'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createGlyph26Evaluator}=require('../src/v3-audit/policies/glyph26Policy');
const {buildV3Groups}=require('../src/v3-audit/ui-model');
const {auditQuality}=require('../src/design-check/result-groups');
function desktopFixture(){
 const source='old',target='new',props={Style:'Line',Color:'False'};
 const catalogs={default:{oldIcons:[{key:source}],newIcons:[{key:target,familyId:'a',width:20,height:20,properties:props}],mappings:[{oldKey:source,newKey:target}],observedIcons:[],legacyCurrencies:{sourceKeys:[],rows:[]}},services:{newIcons:[],observedIcons:[]}};
 const detection={containers:[],iconViewSets:[],protectedComponentSets:[],protectedComponents:[],protectedFixedIconRules:[],protectedSourceIconSlots:[],serviceHeaderSets:[]};
 const page={type:'PAGE'},owner={id:'owner',type:'INSTANCE',parent:page,main:{parent:{type:'COMPONENT_SET',key:'f188fb1de981b2f32966f4844a4b10cffdb81c35'}}};
 const property='Icon 16#448:13',slot={id:'slot',type:'INSTANCE',parent:owner,main:{parent:{type:'COMPONENT_SET',key:'913a526e98f177533ca3e4495d6658d0120e6afe'}},componentProperties:{Size:{value:'16'},Type:{value:'Icon'},[property]:{type:'INSTANCE_SWAP'}}};
 slot.main.parent.componentPropertyDefinitions={Size:{variantOptions:['16','20','20 (glyph-26)','24']}};
 const node={id:'icon',type:'INSTANCE',parent:slot,main:{key:source},componentPropertyReferences:{mainComponent:property}};
 return {catalogs,detection,node,slot,page};
}
test('Web audit reuses the exact ReGlyph slot and size policy, preserving manual and outside-slot outcomes',async()=>{
 const f=desktopFixture(),evaluate=createGlyph26Evaluator(f,{desktop:true,readMain:async n=>n.main});
 const found=await evaluate(f.node);assert.equal(found.status,'violation');assert.equal(found.targetKey,'new');
 f.catalogs.default.newIcons[0].width=24;assert.equal((await evaluate(f.node)).status,'warning');
 f.node.parent=f.page;assert.equal((await evaluate(f.node)).status,'not-applicable');
 f.node.parent=f.slot;delete f.node.componentPropertyReferences;assert.equal((await evaluate(f.node)).status,'not-applicable');
});
test('Web icon reads preserve cancellation and unknown identity outcomes',async()=>{
 const f=desktopFixture();let calls=0;
 const evaluate=createGlyph26Evaluator(f,{desktop:true,readMain:async n=>{if(++calls>1)throw Error('unreadable');return n.main;}});
 assert.equal((await evaluate(f.node)).status,'unknown');
 await assert.rejects(createGlyph26Evaluator(f,{desktop:true,readMain:async n=>n.main,guard(){throw Error('cancelled');}})(f.node),/cancelled/);
});
test('clean UI is never inferred from missing, incomplete or stale icon coverage',()=>{
 const result={visibleViews:{},glyph26:{status:'complete'}};
 const clean=buildV3Groups(result,{pickerLabel:'Desktop'});assert.equal(auditQuality(clean),'clean');assert(clean.groups.some(g=>g.id==='icons'));
 for(const status of ['incomplete',undefined]){const summary=buildV3Groups({...result,glyph26:status?{status}:undefined},{pickerLabel:'Desktop'});assert.notEqual(auditQuality(summary),'clean');}
 assert.notEqual(auditQuality({...clean,stale:true}),'clean');assert.notEqual(auditQuality(clean,true),'clean');assert.notEqual(auditQuality(buildV3Groups(null,{pickerLabel:'Desktop'})),'clean');
});
