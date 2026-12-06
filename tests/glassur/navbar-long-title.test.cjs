const test=require('node:test'),assert=require('node:assert/strict'),catalog=require('../fixtures/glassur-catalog.json'),planning=require('../../src/skills/glassur/recipe-helpers'),{createGlassyMigration}=require('../../src/skills/glassur/migration.js');
test('explicitly hidden subtitle containers choose Title without requesting hidden text or badges',async()=>{
 for(const type of ['TitleSubtitle','TitleSubtitleBadgeLeft','TitleSubtitleBadgeRight']){const f=fixture({type}),header=f.root.children[0],subtitle=header.children.find(n=>n.name==='_subtitle');const wrapper={type:'FRAME',name:'Subtitle',visible:false,opacity:1,parent:header,children:[subtitle]};subtitle.parent=wrapper;header.children[header.children.indexOf(subtitle)]=wrapper;const badge=header.children.find(n=>n.name==='badge_s');if(badge){header.children.splice(header.children.indexOf(badge),1);wrapper.children.push(badge);badge.parent=wrapper;}
 const audit=await f.engine.audit(f.root,f.source);assert.equal(audit.state.type,'Title');assert.equal(audit.state.title,'Exact title');assert.equal(audit.state.badge,null);assert.deepEqual(audit.missingFields,[]);}
});
test('hidden badge with a visible subtitle chooses TitleSubtitle; missing subtitle structure still blocks',async()=>{
 const f=fixture({type:'TitleSubtitleBadgeLeft'});f.root.children[0].children.find(n=>n.name==='badge_s').visible=false;const a=await f.engine.audit(f.root,f.source);assert.equal(a.state.type,'TitleSubtitle');assert.equal(a.state.subtitle,'Exact subtitle');assert.deepEqual(a.missingFields,[]);
 const broken=fixture({type:'TitleSubtitle'});broken.root.children[0].children=broken.root.children[0].children.filter(n=>n.name!=='_subtitle');assert.deepEqual((await broken.engine.audit(broken.root,broken.source)).missingFields,['subtitle']);
});
function fixture({gap=12,shown=true,title='Exact title',type='Title',modal=false,resultScreen=false,actions='Empty',positioning='AUTO',absoluteWrapper=false,resetPositioning=false}={}){
  const source=catalog.sources.find(s=>s.name==='NavigationBar / '+(modal?'Modal':'Default')),family=catalog.targets.find(f=>f.id===(modal?'11270:808':'9035:11864'));
  const make=(type,name,children=[])=>{const n={type,name,children,visible:true,opacity:1};children.forEach(c=>c.parent=n);return n;};
  const text=(name,characters)=>({...make('TEXT',name),characters});
  const badgePaint={type:'SOLID',opacity:1,color:{r:0,g:.8,b:.3},boundVariables:{color:{type:'VARIABLE_ALIAS',id:'green-status'}}};
  function badge(original=false){const dot={...make('ELLIPSE','icon'),fills:[original?badgePaint:{type:'SOLID',color:{r:0,g:0,b:0}}],strokes:[]},b=make('INSTANCE','badge_s',[dot]);b.getMainComponentAsync=async()=>({key:'deafb31762209ffc9abb376ab8da6c02fc74ae06'});return b;}
  const accessory=make('INSTANCE','.Accessory / Glyph');accessory.visible=shown;accessory.getMainComponentAsync=async()=>({key:'7cb7dde336984d6fa57baf7cb2396bb811a08500'});
  const root=make('INSTANCE','Legacy',[make('FRAME','Header',[text('_title',title),text('_subtitle','Exact subtitle')]),accessory]);
  if(type.includes('Badge')){const b=badge(true);b.parent=root.children[0];root.children[0].children.push(b);}
  Object.assign(root,{id:'nav',x:10,y:20,width:375,height:116,rotation:0,layoutPositioning:positioning,layoutSizingHorizontal:'FIXED',layoutSizingVertical:'FIXED',componentProperties:{Type:type,Actions:actions}});
  const parent=make('FRAME','Canvas',[root]);parent.id='parent';parent.fills=[{type:'SOLID',color:{r:1,g:0,b:0}}];root.fills=[{type:'SOLID',color:{r:0,g:1,b:0}}];parent.layoutMode=positioning==='ABSOLUTE'?'VERTICAL':'NONE';if(absoluteWrapper){parent.name='Header';parent.layoutPositioning='ABSOLUTE';const canvas=make('FRAME','Canvas',[parent]);canvas.id='canvas';canvas.layoutMode='VERTICAL';}
  if(resultScreen){parent.type='INSTANCE';parent.name='Renamed result';parent.getMainComponentAsync=async()=>({key:'result-variant',parent:{type:'COMPONENT_SET',key:'dd134e78b30b144f5fa9471e40367f51d7a1128d'}});}
  let main={key:source.variants[0].key,parent:{type:'COMPONENT_SET',key:source.key}};
  function target(v){return{key:v.key,parent:{type:'COMPONENT_SET',key:family.key},children:[make('FRAME','Header',[text('Title','Default'),text('Subtitle','Default subtitle')])],properties:v.properties};}
  root.getMainComponentAsync=async()=>main;root.removeOverrides=()=>{};
  function layout(v){if(resetPositioning)root.layoutPositioning='AUTO';main=target(v);root.componentProperties={...v.properties};const titleNode=text('Title','Default'),subtitleNode=text('Subtitle','Default subtitle');titleNode.absoluteBoundingBox={x:64+gap,y:20,width:100,height:22};const back=make('FRAME','BackButton');back.absoluteBoundingBox={x:20,y:20,width:44,height:44};root.children=[make('FRAME','Header',[titleNode,subtitleNode]),back];if(actions!=='Empty'){const buttons=make('INSTANCE','Buttons');buttons.getMainComponentAsync=async()=>({key:'button-main',parent:{type:'COMPONENT_SET',key:'073805588c8cb337545c17845bfa1ea9cee3170b'}});buttons.removeOverrides=()=>{};buttons.setProperties=()=>{};buttons.swapComponent=()=>{buttons.children=Array.from({length:actions==='2 Icons'?2:1},()=>{const icon=make('INSTANCE','diamonds');icon.parent=buttons;icon.getMainComponentAsync=async()=>({key:'default-icon'});return icon;});};buttons.swapComponent();root.children.push(buttons);}root.children.forEach(c=>c.parent=root);}
  const baseLayout=layout;
  layout=v=>{baseLayout(v);if(type.includes('Badge')){const b=badge();b.parent=root.children[0];root.children[0].children.push(b);}};
  root.swapComponent=t=>layout(family.variants.find(v=>v.key===t.key));
  root.setProperties=p=>{if('LongTitle'in p&&p.LongTitle!==root.componentProperties.LongTitle)layout(family.variants.find(v=>Object.entries({...root.componentProperties,LongTitle:p.LongTitle}).filter(([k])=>k in v.properties).every(([k,x])=>v.properties[k]===x)));Object.assign(root.componentProperties,p);};
  const engine=createGlassyMigration({getNodeByIdAsync:async id=>id===parent.id?parent:root},catalog,async key=>{const v=family.variants.find(v=>v.key===key);return v?target(v):{key,children:[]};},planning);
  return{root,source,engine};
}
for(const gap of [11.99,0,-3,12,12.01,100])test('Navbar migration chooses LongTitle for gap '+gap,async()=>{
  const f=fixture({gap}),audit=await f.engine.audit(f.root,f.source),result=await f.engine.execute(f.root,f.source,audit,audit.targetKey);
  assert.equal(result.navbarHeader.LongTitle,gap<12?'True':'False');assert.ok(Math.abs(result.navbarHeader.minimumGap-gap)<1e-9);
  assert.equal(f.root.children[0].children[0].characters,'Exact title');assert.equal(f.root.x,10);assert.equal(f.root.y,20);
  assert.equal((await f.root.getMainComponentAsync()).key,result.targetKey);
});
test('Navbar with hidden back or blank title does not activate LongTitle',async()=>{for(const options of [{shown:false,gap:0},{title:' ',gap:0}]){const f=fixture(options),audit=await f.engine.audit(f.root,f.source),result=await f.engine.execute(f.root,f.source,audit,audit.targetKey);assert.equal(result.navbarHeader.LongTitle,'False');assert.equal(result.navbarHeader.minimumGap,null);}});
test('Navbar title and subtitle survive the LongTitle variant change',async()=>{const f=fixture({gap:3,type:'TitleSubtitle'}),audit=await f.engine.audit(f.root,f.source);await f.engine.execute(f.root,f.source,audit,audit.targetKey);assert.equal(f.root.children[0].children[1].characters,'Exact subtitle');});
test('nested Navbar with inherited coordinates does not write the readonly transform again',async()=>{
  const f=fixture();f.root.parent.type='INSTANCE';f.root.parent.getMainComponentAsync=async()=>({key:'unrelated-container'});
  Object.defineProperty(f.root,'x',{get:()=>10,set(){throw new Error('readonly transform');}});Object.defineProperty(f.root,'y',{get:()=>20,set(){throw new Error('readonly transform');}});
  const audit=await f.engine.audit(f.root,f.source);assert.equal((await f.engine.execute(f.root,f.source,audit,audit.targetKey)).status,'replaced');
});
test('components inside ResultScreen are excluded from migration even when selected directly',async()=>{
  const f=fixture({resultScreen:true,type:'Empty'});for(const family of ['navigation-bars','toggle','keyboards'])await assert.rejects(()=>f.engine.audit(f.root,{...f.source,family}),{code:'result-screen-separate'});
});
test('external legacy segments in Header are absorbed with labels, selection and absolute Scroll',async()=>{
  const f=fixture(),header=f.root.parent;header.name='Header';header.layoutPositioning='ABSOLUTE';header.layoutMode='VERTICAL';
  const source=catalog.sources.find(s=>s.family==='segmented'),segment={id:'external',type:'INSTANCE',name:'Renamed',visible:true,opacity:1,parent:header,children:[],getMainComponentAsync:async()=>({key:source.variants[0].key,parent:{type:'COMPONENT_SET',key:source.key}})};
  segment.children=[true,false].map((selected,i)=>{const n={id:'seg'+i,type:'INSTANCE',name:'Option',visible:true,opacity:1,parent:segment,children:[],getMainComponentAsync:async()=>({key:selected?'972bb4d2cb46d8165cb51db9014581d16bb8b5de':'2aad30340f93975c14487417fe2bc576a64ba473'})};n.children=[{type:'TEXT',name:'_label',characters:'Label '+i,parent:n,visible:true,opacity:1}];return n;});header.children.push(segment);
  const audit=await f.engine.audit(f.root,f.source);assert.equal(audit.state.externalSegmentsId,'external');assert.deepEqual(audit.state.segments.slots.map(x=>x.text),['Label 0','Label 1']);assert.equal(audit.state.segments.slots[0].selected,true);assert.equal(audit.state.scroll,'True');
  assert.equal(catalog.targets.find(f=>f.id==='9035:11864').variants.find(v=>v.key===audit.targetKey).properties['👻 SegmentedControl'],'True');
});
test('both Navbar badge positions retain source color and variable binding after LongTitle switching',async()=>{
  for(const type of ['TitleSubtitleBadgeLeft','TitleSubtitleBadgeRight'])for(const gap of [3,20]){
    const f=fixture({type,gap}),audit=await f.engine.audit(f.root,f.source);const before=JSON.stringify(audit.state.badge);
    await f.engine.execute(f.root,f.source,audit,audit.targetKey);
    const badge=f.root.children[0].children.find(n=>n.name==='badge_s'),dot=badge.children[0];
    assert.equal(JSON.stringify({fills:dot.fills,strokes:dot.strokes,opacity:dot.opacity}),before);
    assert.equal(f.root.componentProperties.LongTitle,gap<12?'True':'False');
  }
});
test('Modal close button does not invoke the back button rule',async()=>{const f=fixture({gap:0,modal:true}),audit=await f.engine.audit(f.root,f.source),result=await f.engine.execute(f.root,f.source,audit,audit.targetKey);assert.equal(result.navbarHeader,undefined);});

test('missing action icons stay empty through LongTitle switching while buttons and back remain',async()=>{
  for(const actions of ['1 Icon','2 Icons']){const f=fixture({gap:0,actions}),audit=await f.engine.audit(f.root,f.source);assert.equal(audit.needsIconReplacement,true);assert.deepEqual(audit.missingFields,[]);await f.engine.execute(f.root,f.source,audit,audit.targetKey);const buttons=f.root.children.find(n=>n.name==='Buttons');assert.equal(buttons.children.length,actions==='2 Icons'?2:1);assert.ok(buttons.children.every(n=>n.visible===false));assert.equal(f.root.children.find(n=>n.name==='BackButton').visible,true);}
});

test('absolute Navbar keeps placement and chooses Scroll for Default and Modal',async()=>{
  for(const modal of [false,true]){const f=fixture({modal,positioning:'ABSOLUTE',resetPositioning:true}),audit=await f.engine.audit(f.root,f.source);assert.equal(audit.state.scroll,'True');const result=await f.engine.execute(f.root,f.source,audit,audit.targetKey);assert.equal(f.root.layoutPositioning,'ABSOLUTE');assert.equal(f.root.x,10);assert.equal(f.root.y,20);assert.equal(f.root.componentProperties['👻 Scroll'],'True');assert.equal((await f.root.getMainComponentAsync()).key,result.targetKey);}
});
test('absolute single-child Header enables Scroll without making its inner Navbar absolute',async()=>{
  const f=fixture({absoluteWrapper:true}),audit=await f.engine.audit(f.root,f.source);assert.equal(audit.state.scroll,'True');await f.engine.execute(f.root,f.source,audit,audit.targetKey);assert.equal(f.root.parent.layoutPositioning,'ABSOLUTE');assert.equal(f.root.layoutPositioning,'AUTO');assert.equal(f.root.componentProperties['👻 Scroll'],'True');
});
test('ordinary Navbar retains the non-scrolling default',async()=>{const f=fixture(),audit=await f.engine.audit(f.root,f.source);assert.equal(audit.state.scroll,'False');await f.engine.execute(f.root,f.source,audit,audit.targetKey);assert.equal(f.root.layoutPositioning,'AUTO');assert.equal(f.root.componentProperties['👻 Scroll'],'False');});
test('old manual target cannot disable Scroll on an absolute Navbar',async()=>{const f=fixture({positioning:'ABSOLUTE'}),family=catalog.targets.find(f=>f.id==='9035:11864'),key=family.variants.find(v=>v.properties.Type==='Title'&&v.properties.LongTitle==='False'&&v.properties['👻 Scroll']==='False'&&v.properties['👻 SegmentedControl']==='False').key;const audit=await f.engine.audit(f.root,f.source,undefined,{targetKey:key});assert.notEqual(audit.targetKey,key);});

test('absolute Header clears only the external wrapper fill',async()=>{const f=fixture({absoluteWrapper:true}),before=JSON.stringify(f.root.fills),audit=await f.engine.audit(f.root,f.source);assert.equal(audit.state.headerContainerId,f.root.parent.id);await f.engine.execute(f.root,f.source,audit,audit.targetKey);assert.deepEqual(f.root.parent.fills,[]);assert.equal(JSON.stringify(f.root.fills),before);assert.equal(f.root.parent.layoutPositioning,'ABSOLUTE');});
test('ordinary non-Header parent keeps its fill',async()=>{const f=fixture({positioning:'ABSOLUTE'}),before=JSON.stringify(f.root.parent.fills),audit=await f.engine.audit(f.root,f.source);await f.engine.execute(f.root,f.source,audit,audit.targetKey);assert.equal(JSON.stringify(f.root.parent.fills),before);});
function compositeFixture(absolute=true){
  const f=fixture(),header=f.root.parent;header.name='Header';header.layoutPositioning=absolute?'ABSOLUTE':'AUTO';header.layoutMode='VERTICAL';header.layoutSizingHorizontal='FIXED';header.layoutSizingVertical='HUG';header.paddingTop=4;header.paddingBottom=12;header.paddingLeft=0;header.paddingRight=0;header.itemSpacing=8;
  const family=catalog.sources.find(s=>s.family==='segmented'),segment={id:'external',type:'INSTANCE',name:'Renamed',visible:true,opacity:1,parent:header,layoutPositioning:'AUTO',children:[],getMainComponentAsync:async()=>({key:family.variants[0].key,parent:{type:'COMPONENT_SET',key:family.key}})};
  segment.children=[true,false].map((selected,i)=>{const n={type:'INSTANCE',name:'Option',visible:true,opacity:1,parent:segment,children:[],getMainComponentAsync:async()=>({key:selected?'972bb4d2cb46d8165cb51db9014581d16bb8b5de':'2aad30340f93975c14487417fe2bc576a64ba473'})};n.children=[{type:'TEXT',name:'_label',characters:'Segment '+i,parent:n,visible:true,opacity:1}];return n;});
  const chips={id:'chips',type:'INSTANCE',name:'Anything',visible:true,opacity:1,parent:header,children:[],layoutPositioning:'AUTO',paddingTop:12,paddingBottom:12,paddingLeft:20,paddingRight:20,getMainComponentAsync:async()=>({key:'unrelated'})};header.children.push(segment,chips);return{...f,header,segment,chips};
}
for(const absolute of [false,true])test('composite Header keeps additional rows and chooses non-scrolling Navbar; absolute='+absolute,async()=>{
 const f=compositeFixture(absolute),before=JSON.stringify([f.chips.paddingLeft,f.chips.paddingRight,f.chips.paddingTop,f.chips.paddingBottom]),a=await f.engine.audit(f.root,f.source);
 assert.equal(a.state.scroll,'False');assert.equal(a.state.headerGroup.sharedBackground,absolute);assert.equal(a.state.externalSegmentsId,'external');assert.equal(a.state.segments.slots[1].text,'Segment 1');assert.equal(a.state.headerGroup.snapshot.itemSpacing,8);assert.equal(a.state.headerGroup.snapshot.paddingTop,4);assert.equal(JSON.stringify([f.chips.paddingLeft,f.chips.paddingRight,f.chips.paddingTop,f.chips.paddingBottom]),before);
});
test('composite absolute Header cannot be changed to Scroll=True by an obsolete manual choice',async()=>{const f=compositeFixture(),family=catalog.targets.find(f=>f.id==='9035:11864'),key=family.variants.find(v=>v.properties.Type==='Title'&&v.properties.LongTitle==='False'&&v.properties['👻 Scroll']==='True'&&v.properties['👻 SegmentedControl']==='True').key;const a=await f.engine.audit(f.root,f.source,undefined,{targetKey:key});assert.notEqual(a.targetKey,key);assert.equal(a.state.scroll,'False');});
test('changing Header spacing during import invalidates the recorded Navbar audit',async()=>{const f=compositeFixture(false),a=await f.engine.audit(f.root,f.source);f.header.itemSpacing=24;await assert.rejects(()=>f.engine.execute(f.root,f.source,a,a.targetKey),{code:'source-changed'});});
