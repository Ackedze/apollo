const test=require('node:test'),assert=require('node:assert/strict');
const config=require('../fixtures/glassur-catalog.json').resultScreen,catalog=require('../fixtures/glassur-catalog.json');
const {createGlassyResultScreen}=require('../../src/skills/glassur/result-screen.js'),{createGlassyMigration}=require('../../src/skills/glassur/migration.js'),planning=require('../../src/skills/glassur/recipe-helpers');
const glass='👻 LiquidGlassEffect',preset='👻 Preset';
function fixture(variant=config.variants.find(v=>v.properties[glass]==='False'),legacy=false){
 const targetVariant=config.variants.find(v=>v.properties[glass]==='True'&&v.properties[preset]===variant.properties[preset]&&v.properties.BlurEffect===variant.properties.BlurEffect);
 const prop=p=>Object.fromEntries(Object.entries(p).map(([k,value])=>[k,{value,type:typeof value==='boolean'?'BOOLEAN':'VARIANT'}]));
 const text=characters=>({type:'TEXT',name:'text',characters,visible:true,opacity:1,width:100,height:20,x:0,y:0});
 function instance(key,set,children=[],p={}){const n={id:key,type:'INSTANCE',name:key,visible:true,opacity:1,width:375,height:812,x:0,y:0,children,componentProperties:prop(p),main:{key,parent:{type:'COMPONENT_SET',key:set}},getMainComponentAsync:async()=>n.main,setProperties(p){for(const[k,value]of Object.entries(p))this.componentProperties[k]={...this.componentProperties[k],value};},swapComponent(main){this.main=main;},removeOverrides(){assert.fail('Must not reset ResultScreen overrides');}};children.forEach(c=>c.parent=n);return n;}
 const nav=instance('old-nav','63ebc76450fc4eca2e3580eeec8951336937c046',[text('Old navbar custom title'),text('Old navbar custom subtitle')],{Type:'TitleSubtitle',Actions:'Empty'});
 nav.removeOverrides=()=>{nav.children[0].characters='Library navbar title';nav.children[1].characters='Library navbar subtitle';};
 const close=instance('7cb7dde336984d6fa57baf7cb2396bb811a08500','close');
 close.removeOverrides=()=>{};
 const content=instance('final','final',[text('Custom amount 123'),{...text('Image'),type:'RECTANGLE',fills:[{type:'IMAGE',imageHash:'custom-hash'}]}]);
 const children=[{type:'FRAME',name:'Overlay',children:[]},instance('button','button',[text('Custom button')]),content,instance('home','home'),nav,close,instance('lottie','lottie')];
 const properties={...variant.properties,'CloseButton#121984:0':false,'LottieView#117425:0':true};
 if(legacy){delete properties[glass];properties[preset]=properties[preset][0].toLowerCase()+properties[preset].slice(1);properties['👻 showCloseButton#113055:0']=properties['CloseButton#121984:0'];delete properties['CloseButton#121984:0'];}
 const n=instance(variant.key,config.key,children,properties);n.id='result';n.name='Renamed result';n.layoutSizingHorizontal='FIXED';n.layoutSizingVertical='FIXED';n.layoutPositioning='AUTO';n.rotation=0;n.resize=(w,h)=>{n.width=w;n.height=h;};const parent={id:'page',type:'FRAME',layoutMode:'NONE',children:[n]};n.parent=parent;
 const targetNav=instance('new-nav','c4d0453bb48aff0aaaed1f8122167d3338ae0440',[text('Library navbar title'),text('Library navbar subtitle')],{Type:'TitleSubtitle','👻 Scroll':'False'});
 const target=instance(targetVariant.key,config.key,[children[0],children[1],content,children[3],targetNav,instance('0ca0276c921d86bf575acda3d3fd58bcbc0a4cec','close'),children[6]]);target.key=targetVariant.key;target.componentPropertyDefinitions=config.definitions;
 n.swapComponent=main=>{n.main=main.main;n.componentProperties=prop({...targetVariant.properties,'CloseButton#121984:0':true,'LottieView#117425:0':false});};
 const originalSet=n.setProperties;n.setProperties=function(p){originalSet.call(this,p);if(p[glass]==='True')this.main=target.main;};
 const figma={mixed:Symbol(),getNodeByIdAsync:async()=>n};const identity=async n=>({mainKey:n.main.key,setKey:n.main.parent.key});const fonts=async()=>{};
 const recipe=createGlassyResultScreen(figma,config,{identity,fonts,rule:catalog.scope.resultScreen});return{n,target,nav,content,recipe,figma,identity};
}
for(const legacy of [false,true])for(const variant of config.variants.filter(v=>v.properties[glass]==='False'))test('ResultScreen keeps content and maps '+variant.name+' legacy schema='+legacy,async()=>{
 const f=fixture(variant,legacy),a=await f.recipe.audit(f.n),prepared=await f.recipe.prepare(f.target),r=await f.recipe.apply(f.n,a.state,f.target,prepared);
 assert.equal(r.preservedContent,true);assert.equal(f.nav.children[0].characters,'Library navbar title');assert.equal(f.nav.children[1].characters,'Library navbar subtitle');assert.equal(r.navbarText,'library-default');assert.equal(f.content.children[0].characters,'Custom amount 123');assert.equal(f.n.componentProperties['CloseButton#121984:0'].value,false);assert.equal(f.n.componentProperties['LottieView#117425:0'].value,true);assert.equal(f.n.componentProperties[preset].value,variant.properties[preset]);
});
test('ResultScreen rejects unknown family, variant and action content',async()=>{
 for(const mutate of [f=>f.n.main.parent.key='unknown',f=>f.n.componentProperties.BlurEffect.value='unknown',f=>f.nav.componentProperties.Actions.value='1 Icon']){const f=fixture();mutate(f);await assert.rejects(()=>f.recipe.audit(f.n));}
});
test('lost ResultScreen content fails validation',async()=>{const f=fixture(),a=await f.recipe.audit(f.n),p=await f.recipe.prepare(f.target);const set=f.n.setProperties;f.n.setProperties=function(props){set.call(this,props);f.content.children[0].characters='lost';};await assert.rejects(()=>f.recipe.apply(f.n,a.state,f.target,p),{code:'result-screen-content-validation'});});
test('ResultScreen preflight import failure never mutates and stale content blocks execution',async()=>{
 for(const failure of ['import','stale']){const f=fixture(),source=catalog.sources.find(s=>s.family==='result-screens');let imports=0;const engine=createGlassyMigration(f.figma,catalog,async()=>{imports++;if(failure==='import')throw Error('offline');return f.target;},planning);const a=await engine.audit(f.n,source);if(failure==='stale')f.content.children[0].characters='changed';await assert.rejects(()=>engine.execute(f.n,source,a,a.targetKey),failure==='stale'?{code:'source-changed'}:/offline/);assert.equal(f.n.componentProperties[glass].value,'False');assert.equal(imports,1);}
});
test('ResultScreen mutation failure is marked for shared controller rollback',async()=>{const f=fixture(),source=catalog.sources.find(s=>s.family==='result-screens'),engine=createGlassyMigration(f.figma,catalog,async()=>f.target,planning),a=await engine.audit(f.n,source);f.nav.swapComponent=()=>{throw Error('swap failed');};await assert.rejects(()=>engine.execute(f.n,source,a,a.targetKey),e=>e.mutated===true&&e.message==='swap failed');});

test('ResultScreen checks explicit style overrides and rejects unsupported fields before mutation',async()=>{
 const f=fixture();f.content.fills=[{type:'SOLID',color:{r:1,g:0,b:0}}];f.n.overrides=[{id:f.content.id,overriddenFields:['fills']}];const a=await f.recipe.audit(f.n),p=await f.recipe.prepare(f.target);f.content.fills=[];await assert.rejects(()=>f.recipe.apply(f.n,a.state,f.target,p),{code:'result-screen-override-validation'});
 const g=fixture();g.n.overrides=[{id:g.content.id,overriddenFields:['unknownField']}];await assert.rejects(()=>g.recipe.audit(g.n),{code:'result-screen-override-unsupported'});
});
test('ResultScreen uses current preset and protects fixed screen dimensions',async()=>{const f=fixture(),source=catalog.sources.find(s=>s.family==='result-screens'),engine=createGlassyMigration(f.figma,catalog,async()=>f.target,planning);f.n.width=393;f.n.height=852;const a=await engine.audit(f.n,source);const r=await engine.execute(f.n,source,a,a.targetKey);assert.equal(r.validation,'passed');assert.deepEqual([f.n.width,f.n.height],[393,852]);});

test('explicit styled text runs are preserved and verified',async()=>{const f=fixture(),t=f.content.children[0];t.id='styled-text';t.getStyledTextSegments=()=>[{characters:t.characters,fontName:{family:'Inter',style:'Regular'}}];f.n.overrides=[{id:t.id,overriddenFields:['styledTextSegments']}];const a=await f.recipe.audit(f.n),p=await f.recipe.prepare(f.target);await f.recipe.apply(f.n,a.state,f.target,p);assert.equal(t.characters,'Custom amount 123');});

test('ResultScreen does not silently discard bound properties',async()=>{const f=fixture();f.n.componentProperties['LottieView#117425:0'].boundVariables={value:{id:'variable'}};await assert.rejects(()=>f.recipe.audit(f.n),{code:'result-screen-bound-property'});});

test('old ResultScreen close glyph never requires manual choice; missing glass axis updates automatically',async()=>{for(const legacy of [false,true]){const f=fixture(undefined,legacy);f.n.children[5].main.key='legacy-close';f.n.children[5].children=[{...f.content,id:'old-close-glyph',main:{key:'legacy-glyph',parent:{type:'COMPONENT_SET',key:'legacy-icons'}}}];const a=await f.recipe.audit(f.n),p=await f.recipe.prepare(f.target),r=await f.recipe.apply(f.n,a.state,f.target,p);assert.equal(a.manualFields.length,0);assert.equal(a.missingFields.length,0);assert.equal(r.componentUpdated,legacy);assert.equal(f.n.componentProperties[glass].value,'True');assert.equal(f.n.children[5].main.key,'0ca0276c921d86bf575acda3d3fd58bcbc0a4cec');}});

test('ResultScreen preflight reads definitions from component set, never from its variant',async()=>{const f=fixture();f.target.parent={type:'COMPONENT_SET',componentPropertyDefinitions:config.definitions};Object.defineProperty(f.target,'componentPropertyDefinitions',{get(){throw Error('Variant definitions are forbidden by Figma');}});const a=await f.recipe.audit(f.n),prepared=await f.recipe.prepare(f.target,a.state);await f.recipe.apply(f.n,a.state,f.target,prepared);assert.equal(f.n.componentProperties[glass].value,'True');});

test('ResultScreen migrates a missing or disabled live glass axis even when its recorded key is already a True variant',async()=>{
 for(const legacy of [true,false]){
  const f=fixture(undefined,legacy);f.n.main.key=f.target.key;
  const before=await f.recipe.audit(f.n),prepared=await f.recipe.prepare(f.target,before.state);
  const receipt=await f.recipe.apply(f.n,before.state,f.target,prepared);
  assert.equal(receipt.componentUpdated,legacy);assert.equal(f.n.componentProperties[glass].value,'True');
  assert.equal(f.content.children[0].characters,'Custom amount 123');assert.equal(f.n.componentProperties['CloseButton#121984:0'].value,false);
 }
});

test('ResultScreen refreshes a Light preview to Dark and applies the LG mode after migration',async()=>{
 const f=fixture(),source=catalog.sources.find(s=>s.family==='result-screens');
 const legacy={id:'legacy',key:catalog.appearance.legacyCollectionKey,modes:[{modeId:'Light',name:'BlueTint Light'},{modeId:'Dark',name:'BlueTint Dark'}]},modern={id:'glass',key:catalog.appearance.glassCollectionKey,modes:[{modeId:'Light',name:'Light'},{modeId:'Dark',name:'Dark'}]};
 f.figma.variables={getVariableCollectionByIdAsync:async id=>({legacy,glass:modern})[id]};f.n.parent.explicitVariableModes={legacy:'Light'};f.n.resolvedVariableModes={glass:'Light'};f.n.setExplicitVariableModeForCollection=(c,id)=>{f.n.resolvedVariableModes[c.id]=id;};
 const engine=createGlassyMigration(f.figma,catalog,async()=>f.target,planning),audit=await engine.audit(f.n,source);f.n.parent.explicitVariableModes.legacy='Dark';const result=await engine.execute(f.n,source,audit,audit.targetKey);assert.equal(result.appearance.mode,'Dark');assert.equal(f.n.resolvedVariableModes.glass,'Dark');assert.equal(f.content.children[0].characters,'Custom amount 123');
});
