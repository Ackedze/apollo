'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {pickerGroups,draftVariant,initialDraft,booleanProperties,resultGroups}=require('../src/skills/glassur/choice-model');
const catalog=require('./fixtures/glassur-catalog.json');
test('picker preserves Glassur categories, default representatives and all three non-scrolling TabBar presets',()=>{
 const groups=pickerGroups(catalog);assert.deepEqual(groups.map(g=>[g.name,g.items.length]),[['Alert',1],['NavBar',2],['Keyboard',1],['Segmented Control',1],['TabBar',3],['Toggle',1],['ResultScreen',1]]);
 assert.deepEqual(pickerGroups(catalog,'  NAVBAR ').map(g=>g.items.length),[2]);
 assert(pickerGroups(catalog,'LPR').some(g=>g.name==='TabBar'));
 assert.equal(pickerGroups(catalog,'does not exist').length,0);
 assert(!groups.flatMap(g=>g.items).some(x=>x.family.id==='11135:1460'||x.family.structural));
});
test('props retain the edited combination, disable unavailable variants and keep boolean refinements separate from variant selection',()=>{
 const family={definitions:{Size:{type:'VARIANT',defaultValue:'S'},Enabled:{type:'BOOLEAN',defaultValue:true}},variants:[{key:'small',properties:{Size:'S'}},{key:'large',properties:{Size:'L'}}]};
 const draft=initialDraft(family,family.variants[0],{targetDefaults:{Enabled:false},targetProperties:{Enabled:true}});
 assert.deepEqual(draft,{Size:'S',Enabled:true});assert.equal(draftVariant(family,draft).key,'small');
 draft.Size='missing';assert.equal(draftVariant(family,draft),undefined);assert.equal(draft.Size,'missing');
 assert.deepEqual(booleanProperties(family,Object.assign({},draft,{foreign:true})),{Enabled:true});
});
test('source group order keeps manual choices, icon followups, ready operations and completed rows distinct',()=>{
 const groups=resultGroups([{id:'done',status:'replaced'},{id:'ready',status:'pending',executable:true},{id:'icons',status:'replaced',needsIconReplacement:true},{id:'manual',status:'pending',executable:false}]);
 assert.deepEqual(groups.map(g=>[g.title,g.rows.map(r=>r.id)]),[['Требуют вмешательства',['manual']],['Требуют замены иконок',['icons']],['Готовы к замене',['ready']],['Заменены',['done']]]);
});
