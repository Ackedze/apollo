'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {identifyLegacyComponent,excludeResultNavigationBars}=require('../src/skills/shared/liquid-glass-policy');
const {createGlassurPlanner}=require('../src/skills/glassur/planning');
const catalog=require('./fixtures/glassur-catalog.json'),scope=catalog.scope;
const registry={platform:'iOS',scope,families:catalog.sources.map(s=>({key:s.key,variantKeys:s.variants.map(v=>v.key),source:'catalog'}))};
test('replacement identification is exactly the audit detector and never expands its scope using recipe sources',()=>{
 const planner=createGlassurPlanner(registry,catalog);
 for(const family of catalog.sources)for(const variant of family.variants){const identity={platform:'iOS',nodeType:'INSTANCE',name:'Renamed',mainComponentKey:variant.key,componentSetKey:family.key,variantProperties:variant.properties};assert.deepEqual(planner.identify(identity).assessment,identifyLegacyComponent(registry,identity));}
 const empty={platform:'iOS',families:[],scope};assert.equal(createGlassurPlanner(empty,catalog).identify({platform:'iOS',mainComponentKey:catalog.sources[0].key}).source,null);
});
test('Proxy name rule selects only the Proxy-declared recipe, and missing Proxy has no name fallback',()=>{
 const identity={platform:'iOS',nodeType:'INSTANCE',name:'❌Switch'};
 const found=createGlassurPlanner(registry,catalog).identify(identity);assert.equal(found.source.key,scope.nameRules[0].sourceKey);
 assert.equal(createGlassurPlanner(null,catalog).identify(identity).source,null);
 const changed=structuredClone(registry);changed.scope.nameRules[0].sourceKey='0'.repeat(40);assert.equal(createGlassurPlanner(changed,catalog).identify(identity).source,null);
});
test('Proxy scope owns excluded families and Navbar suppression inside ResultScreen',()=>{
 for(const key of scope.excludedFamilies)assert.equal(identifyLegacyComponent(registry,{platform:'iOS',nodeType:'INSTANCE',name:'❌Switch',mainComponentKey:key}).status,'not-applicable');
 const result={id:'result'},nested={id:'nested',parent:result},other={id:'other',parent:result};
 const entries=[result,nested,other],families=new Map([['result',scope.resultScreen.familyKey],['nested',scope.resultScreen.navigationBarKeys[0]],['other','1'.repeat(40)]]),nodes=new Map(entries.map(n=>[n.id,n]));
 assert.deepEqual(excludeResultNavigationBars(entries,families,nodes,registry),[result,other]);
 assert.deepEqual(excludeResultNavigationBars(entries,families,nodes,null),entries);
});
