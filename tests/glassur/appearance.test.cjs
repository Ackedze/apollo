const test=require('node:test'),assert=require('node:assert/strict'),{createGlassyAppearance}=require('../../src/skills/glassur/appearance.js');
const legacy={id:'legacy',key:'2ae5c089455193b1a150088ae44ee3e41cd081cc',modes:[{name:'BlueTint Light',modeId:'light'},{name:'BlueTint Dark',modeId:'dark'},{name:'Indigo Dark',modeId:'indigo'}]};
const glass={id:'glass',key:'baa56655a2bba1d3c183ac124f38eb4c25bafb85',modes:[{name:'Light',modeId:'lg-light'},{name:'Dark',modeId:'lg-dark'}]};
function fixture(){const data={legacy,glass,other:{id:'other',key:'other',modes:[]}},figma={variables:{getVariableCollectionByIdAsync:async id=>data[id]}};return{data,bridge:createGlassyAppearance(figma,require('../fixtures/glassur-catalog.json').appearance)};}
test('Appearance follows the closest explicit source mode including inherited and Indigo Dark',async()=>{
  const {bridge}=fixture(),parent={id:'screen',explicitVariableModes:{legacy:'dark'}},node={id:'component',parent,explicitVariableModes:{}};
  assert.deepEqual(await bridge.capture(node),{mode:'Dark',sourceMode:'BlueTint Dark',ownerId:'screen'});
  node.explicitVariableModes.legacy='light';assert.equal((await bridge.capture(node)).mode,'Light');
  node.explicitVariableModes.legacy='indigo';assert.equal((await bridge.capture(node)).mode,'Dark');
});
test('no explicit Appearance preserves native LG inheritance and ignores old Theme props',async()=>{
  assert.equal(await fixture().bridge.capture({componentProperties:{Theme:'Dark'},resolvedVariableModes:{legacy:'dark'}}),null);
});
test('only LG palette modes change, and the resolved result is checked',async()=>{
  const {bridge}=fixture(),node={resolvedVariableModes:{glass:'lg-light',other:'other-mode'},setExplicitVariableModeForCollection(c,m){this.resolvedVariableModes[c.id]=m;}};
  const r=await bridge.apply(node,{mode:'Dark',ownerId:'screen'});assert.equal(node.resolvedVariableModes.glass,'lg-dark');assert.equal(node.resolvedVariableModes.other,'other-mode');assert.equal(r.collections.length,1);
  await bridge.apply(node,{mode:'Light'});assert.equal(node.resolvedVariableModes.glass,'lg-light');
});
test('missing LG mode and failed mode application are errors rather than successful replacements',async()=>{
  const {data,bridge}=fixture();data.glass={...glass,modes:[]};
  await assert.rejects(()=>bridge.apply({resolvedVariableModes:{glass:'lg-light'}},{mode:'Dark'}),e=>e.code==='appearance-mode-missing');
  const r=fixture();await assert.rejects(()=>r.bridge.apply({resolvedVariableModes:{glass:'lg-light'},setExplicitVariableModeForCollection(){}},{mode:'Dark'}),e=>e.code==='appearance-validation');
});

test('Interface Dynamic BlueTint Dark inherited through nested wrappers forces only LG Dark, preserving unrelated modes',async()=>{
 const {bridge}=fixture(),screen={id:'screen',explicitVariableModes:{legacy:'dark'}},wrapper={id:'wrapper',parent:screen,explicitVariableModes:{}},node={id:'component',parent:wrapper,explicitVariableModes:{},resolvedVariableModes:{glass:'lg-light',other:'unchanged'},setExplicitVariableModeForCollection(c,id){this.resolvedVariableModes[c.id]=id;}};
 const appearance=await bridge.capture(node);await bridge.apply(node,appearance);assert.equal(appearance.sourceMode,'BlueTint Dark');assert.equal(node.resolvedVariableModes.glass,'lg-dark');assert.equal(node.resolvedVariableModes.other,'unchanged');
});
