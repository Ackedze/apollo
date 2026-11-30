const test=require('node:test'),assert=require('node:assert/strict'),catalog=require('../fixtures/glassur-catalog.json'),{createGlassyMigration}=require('../../src/skills/glassur/migration.js');
test('keyboard root styles reset before swap while audited suggestions and visibility survive',async()=>{
  const source=catalog.sources.find(s=>s.family==='keyboards'),family=catalog.targets.find(f=>f.id==='9544:6958'),target=family.variants.find(v=>v.properties.Type==='numeric');
  const topKey='d8f5ee5e048fbd524b85ed76e4a563c0574bec84',topFamily=catalog.dependencies.find(f=>f.key===topKey),topVariant=topFamily.variants.find(v=>v.properties.Type==='suggestions');
  const text=characters=>({type:'TEXT',name:'value',characters,visible:true,opacity:1,textAlignHorizontal:'CENTER'});
  function instance(key,setKey,props,children=[]){const n={type:'INSTANCE',visible:true,opacity:1,componentProperties:props,children,getMainComponentAsync:async()=>({key,parent:{type:'COMPONENT_SET',key:setKey}})};children.forEach(c=>c.parent=n);return n;}
  const labels=['One','Two','Three'],oldTop=instance('old-top','d44d67ccd8b9dede4c1a88753739342f25de1f40',{Type:'suggestions'},labels.map(text)),numeric=instance('old-numeric','61582de5fcbb3d5957921d5b89948f68821782a2',{Type:'numeric'});
  const legacyPaint={type:'SOLID',boundVariables:{color:{id:'iOSKeyboard/neutral1'}}};let overridden=true,main={key:source.variants[0].key,parent:{type:'COMPONENT_SET',key:source.key}};const events=[];
  const root=instance(main.key,source.key,{Type:'numeric','👻 TopBar#1887:0':false},[numeric,oldTop]);Object.assign(root,{id:'keyboard',name:'Keyboard',x:0,y:0,width:393,height:300,rotation:0,layoutPositioning:'AUTO',layoutSizingHorizontal:'FIXED',layoutSizingVertical:'FIXED',fills:[legacyPaint]});root.getMainComponentAsync=async()=>main;
  root.removeOverrides=()=>{events.push('reset');overridden=false;root.componentProperties={Type:'alphabetic'};};
  root.swapComponent=t=>{events.push('swap');main={key:t.key,parent:{type:'COMPONENT_SET',key:family.key}};if(!overridden)root.fills=[];root.componentProperties={'TopBar#9557:0':true,Type:'numeric'};const top=instance(topVariant.key,topKey,{Type:'suggestions'},['A','B','C'].map(text));top.removeOverrides=()=>{};top.swapComponent=()=>{};top.setProperties=p=>Object.assign(top.componentProperties,p);root.children=[top];top.parent=root;};root.setProperties=p=>Object.assign(root.componentProperties,p);
  const parent={id:'frame',type:'FRAME',layoutMode:'NONE',children:[root]};root.parent=parent;
  const topMaster={key:topVariant.key,children:['A','B','C'].map(text)},load=async key=>key===target.key?{key:target.key}:topMaster;
  const engine=createGlassyMigration({},catalog,load,{}),audit=await engine.audit(root,source);const receipt=await engine.execute(root,source,audit,audit.targetKey);
  assert.equal(receipt.validation,'passed');assert.deepEqual(events,['reset','swap']);assert.deepEqual(root.fills,[]);assert.equal(root.componentProperties['TopBar#9557:0'],false);assert.deepEqual(root.children[0].children.map(n=>n.characters),labels);
});
