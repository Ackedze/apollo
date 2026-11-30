const test=require('node:test'),assert=require('node:assert/strict'),catalog=require('../fixtures/glassur-catalog.json'),planning=require('../../src/skills/glassur/recipe-helpers'),{createGlassyMigration}=require('../../src/skills/glassur/migration.js');
let serial=0;
function node(type,name,children=[],props={}){const n={id:'node-'+serial++,type,name,children,componentProperties:props,visible:true,opacity:1,layoutMode:'NONE',layoutSizingHorizontal:'FIXED',layoutSizingVertical:'FIXED',layoutPositioning:'AUTO',width:375,height:812,x:0,y:0,rotation:0};for(const c of children)c.parent=n;return n;}
function text(name,characters){return{...node('TEXT',name),characters};}
function sourceNode(source,props,children=[]){const n=node('INSTANCE',source.name,children,props),v=source.variants.find(v=>Object.entries(props).every(([k,x])=>!v.properties||!(k in v.properties)||v.properties[k]===x))||source.variants[0];n.getMainComponentAsync=async()=>({key:v?.key||source.key,parent:{type:'COMPONENT_SET',key:source.key}});node('FRAME','Canvas',[n]);return n;}
function engine(){return createGlassyMigration({},catalog,()=>assert.fail('Audit must not import or mutate'),planning);}
test('Template segment Navbar resolves actual right icons and text actions like a normal Navbar',async()=>{
  for(const actions of ['1 Icon','2 Icons','TextAction']){
    const source=catalog.sources.find(s=>s.name==='NavigationBar / Template');
    const segments=[true,false].map(selected=>{const n=node('INSTANCE','Segment',[text('_label','Tab')]);n.getMainComponentAsync=async()=>({key:selected?'972bb4d2cb46d8165cb51db9014581d16bb8b5de':'2aad30340f93975c14487417fe2bc576a64ba473'});return n;});
    const glyphs=Array.from({length:actions==='2 Icons'?2:actions==='1 Icon'?1:0},(_,i)=>{const icon=node('INSTANCE','Original');icon.getMainComponentAsync=async()=>({key:'original-'+i});const accessory=node('INSTANCE','.Accessory / Glyph',[icon]);accessory.getMainComponentAsync=async()=>({key:'accessory'});return accessory;});
    const action=node('INSTANCE','❌Action',[text('_label','Продолжить')]);action.visible=actions==='TextAction';action.getMainComponentAsync=async()=>({key:'text-action'});
    const n=sourceNode(source,{Type:'SegmentControl'},[node('FRAME','Header',[text('_title','Заголовок')]),node('FRAME','Glyphs',glyphs),action,...segments]);
    const a=await engine().audit(n,source);assert.equal(a.state.actions,actions);assert.equal(a.targetDefaults['Buttons#9035:0'],true);assert.deepEqual(a.missingFields,[]);
    if(actions==='TextAction')assert.equal(a.state.actionText,'Продолжить');else assert.equal(a.state.icons.length,glyphs.length);
  }
});
test('Navbar with segments retains its visible Header instead of always selecting Empty',async()=>{
  for(const sourceName of ['NavigationBar / Template','NavigationBar / Default'])for(const mode of ['Title','TitleSubtitle','Empty']){
    const source=catalog.sources.find(s=>s.name===sourceName),title=text('_title','Поручение на конвертацию'),subtitle=text('_subtitle','Описание');
    const subtitleGroup=node('FRAME','Subtitle',[subtitle]);subtitleGroup.visible=mode==='TitleSubtitle';
    const header=node('FRAME','Header',[title,subtitleGroup]);header.visible=mode!=='Empty';
    const segments=[true,false].map((selected,i)=>{const s=node('INSTANCE','Segment',[text('_label','Tab '+i)]);s.getMainComponentAsync=async()=>({key:selected?'972bb4d2cb46d8165cb51db9014581d16bb8b5de':'2aad30340f93975c14487417fe2bc576a64ba473'});return s;});
    const n=sourceNode(source,{Type:'SegmentControl',Actions:'Empty'},[header,...segments]),a=await engine().audit(n,source);
    assert.equal(a.state.type,mode);assert.equal(a.state.title,mode==='Empty'?'':'Поручение на конвертацию');
    assert.equal(a.state.subtitle,mode==='TitleSubtitle'?'Описание':'');assert.deepEqual(a.missingFields,[]);
    assert.equal(catalog.targets.flatMap(f=>f.variants).find(v=>v.key===a.targetKey).properties.Type,mode);
    assert.equal(a.state.segments.slots.length,2);
  }
});
function alert({kind='AlertMessage',direct=false,duplicate=false}={}){const source=catalog.sources.find(s=>s.name==='(n)'+(direct?kind:'Alert')),innerSource=catalog.sources.find(s=>s.name==='(n)'+kind),body=node('FRAME','Body',[text('_title','Заголовок\nстрока'),text('_subtitle',''),...duplicate?[text('_title','Другой')]:[]]),actions=node('FRAME','ActionView',[node('FRAME','Action',[text('_title','')]),node('FRAME','Action',[text('_title','Продолжить')])]),field=node('FRAME','Input 25',[text('_value','Запрос')]),children=[body,actions,...kind==='AlertInput'?[field]:[]];return{source,n:direct?sourceNode(source,{Message:'True'},children):sourceNode(source,{ViewType:kind},[sourceNode(innerSource,{Message:'True','Count of Actions':'2 Values',Theme:'Light'},children)])};}
test('Alerts transfer exact multiline/empty texts and button order without manual prompts',async()=>{const {source,n}=alert(),a=await engine().audit(n,source);assert.deepEqual(a.missingFields,[]);assert.deepEqual(a.state.buttons,['','Продолжить']);assert.equal(a.state.title,'Заголовок\nстрока');assert.equal(a.state.message,'');assert.equal(a.state.messageVisible,true);});
test('ambiguous Alert title accepts explicitly empty manual text',async()=>{const {source,n}=alert({duplicate:true}),e=engine(),a=await e.audit(n,source);assert.ok(a.missingFields.includes('title'));await assert.rejects(()=>e.execute(n,source,a,a.targetKey),x=>x.code==='manual-input-required');const done=await e.audit(n,source,undefined,{title:''});assert.deepEqual(done.missingFields,[]);assert.equal(done.state.title,'');});
test('AlertInput requires field state and standalone screen decision',async()=>{const {source,n}=alert({kind:'AlertInput',direct:true}),e=engine();assert.deepEqual((await e.audit(n,source)).missingFields,['fullScreen','fieldState']);assert.deepEqual((await e.audit(n,source,undefined,{fullScreen:'lg',fieldState:'Guess'})).missingFields,['fieldState']);const done=await e.audit(n,source,undefined,{fullScreen:'lg',fieldState:'Placeholder'});assert.deepEqual(done.missingFields,[]);assert.equal(done.state.fieldText,'Запрос');});
function tabFixture(source,props,signature){const icon=node('INSTANCE','Icon');icon.getMainComponentAsync=async()=>({key:signature.iconKey,parent:{type:'COMPONENT_SET',key:signature.iconSetKey}});const tab=node('INSTANCE','Tab / Selected',[icon,text('Value',signature.label)]);tab.getMainComponentAsync=async()=>({key:'selected-tab',parent:{type:'COMPONENT_SET',key:'68666fe64b48b6f138b71affdf240632aadd44fb'}});return sourceNode(source,props,[node('FRAME','TabsStack',[tab])]);}
test('every approved tab is recognized by label and icon identity after arbitrary icon renaming',async()=>{
  const source=catalog.sources.find(s=>s.name==='TabBarV2 ABM');
  for(const [preset,tabs]of Object.entries(catalog.tabbarSignatures))for(let i=0;i<tabs.length;i++){
    const signature={...tabs[i],label:tabs[i].label==='Платежи'?'Платёжи':tabs[i].label},n=tabFixture(source,{'👻 Type':preset==='Default'?'default':preset,'👻 SelectedTab':'99'},signature),tab=n.children[0].children[0];
    tab.children[0].name=i===1?'navigation-history':'Renamed / '+tabs[i].label;
    const helper=node('INSTANCE','Icon');helper.getMainComponentAsync=async()=>({key:'unrelated-label-helper'});helper.parent=tab;tab.children.push(helper);
    const a=await engine().audit(n,source);assert.deepEqual(a.missingFields,[]);assert.equal(a.state.selected,String(i+1));
  }
});
test('renamed Profile keeps the approved Home fallback in all three presets',async()=>{
  const source=catalog.sources.find(s=>s.name==='TabBarV2 ABM'),signature={label:'Профиль',iconKey:'7733a3e9180cc4e75a0a5b10afb85b640a995bda',iconSetKey:'997416d21f462aae1db979224c5b7f82f057162b'};
  for(const preset of ['default','LPR','Holding']){const n=tabFixture(source,{'👻 Type':preset},signature);n.children[0].children[0].children[0].name='person';assert.equal((await engine().audit(n,source)).state.selected,'1');}
});
test('unknown and duplicate matching tab icons never guess an active target',async()=>{
  const source=catalog.sources.find(s=>s.name==='TabBarV2 ABM');
  for(const duplicate of [false,true]){const n=tabFixture(source,{'👻 Type':'default'},catalog.tabbarSignatures.Default[1]),tab=n.children[0].children[0],icon=tab.children[0];
    if(duplicate){const extra=node('INSTANCE','Second icon');extra.getMainComponentAsync=icon.getMainComponentAsync;extra.parent=tab;tab.children.push(extra);}else icon.getMainComponentAsync=async()=>({key:'unknown'});
    assert.deepEqual((await engine().audit(n,source)).missingFields,['selectedTab']);
  }
});
test('reordered TabBar selection follows icon and text instead of old index',async()=>{const source=catalog.sources.find(s=>s.name==='TabBarV2 ABM'),signature=catalog.tabbarSignatures.Default[2],a=await engine().audit(tabFixture(source,{'👻 Type':'default','👻 SelectedTab':'2'},signature),source);assert.deepEqual(a.missingFields,[]);assert.equal(a.state.selected,'3');assert.deepEqual(a.state.sourceTab,signature);});
test('approved Profile rule selects Home in every preset',async()=>{const source=catalog.sources.find(s=>s.name==='TabBarV2 ABM'),signature={label:'Профиль',iconKey:'7733a3e9180cc4e75a0a5b10afb85b640a995bda',iconSetKey:'997416d21f462aae1db979224c5b7f82f057162b'};for(const [preset,selected] of [['default','1'],['LPR','1'],['Holding','1']]){const a=await engine().audit(tabFixture(source,{'👻 Type':preset,'👻 SelectedTab':'3'},signature),source);assert.deepEqual(a.missingFields,[]);assert.equal(a.state.selected,selected);}});
test('ambiguous or absent active tab is never selected by position',async()=>{const source=catalog.sources.find(s=>s.name==='TabBarV2 ABM');for(const selected of [undefined,'0','6','invalid'])assert.deepEqual((await engine().audit(sourceNode(source,{'👻 Type':'default','👻 SelectedTab':selected}),source)).missingFields,['selectedTab']);});
test('generic TabBar keeps preset and active tab explicit',async()=>{const e=engine(),source=catalog.sources.find(s=>s.name==='TabBarV2'),n=sourceNode(source,{}),a=await e.audit(n,source);assert.equal(a.targetKey,null);assert.deepEqual(a.missingFields,['preset','selectedTab']);const done=await e.audit(n,source,undefined,{preset:'Holding',selectedTab:'3'});assert.deepEqual(done.missingFields,[]);assert.equal(done.state.preset,'Holding');});
test('Holding only offers three native tabs',async()=>{const source=catalog.sources.find(s=>s.name==='TabBarV2'),a=await engine().audit(sourceNode(source,{}),source,undefined,{preset:'Holding',selectedTab:'5'});assert.deepEqual(a.missingFields,['selectedTab']);assert.deepEqual(a.manualFields.find(f=>f.id==='selectedTab').options.map(o=>o.value),['1','2','3']);});
test('approved Navbar back accessory maps automatically; hidden and unknown icons remain distinct',async()=>{const source=catalog.sources.find(s=>s.name==='NavigationBar / Default');for(const [key,shown,expected,missing] of [['7cb7dde336984d6fa57baf7cb2396bb811a08500',true,true,[]],['7cb7dde336984d6fa57baf7cb2396bb811a08500',false,false,[]],['custom-icon',true,true,[]]]){const accessory=node('INSTANCE','.Accessory / Glyph');accessory.visible=shown;accessory.getMainComponentAsync=async()=>({key});const a=await engine().audit(sourceNode(source,{Type:'Empty',Actions:'Empty'},[node('FRAME','.NavBar',[accessory])]),source);assert.equal(a.state.leftVisible,expected);assert.deepEqual(a.missingFields,missing);}});
test('Modal uses native right close for the approved accessory',async()=>{const source=catalog.sources.find(s=>s.name==='NavigationBar / Modal'),accessory=node('INSTANCE','.Accessory / Glyph');accessory.getMainComponentAsync=async()=>({key:'7cb7dde336984d6fa57baf7cb2396bb811a08500'});const a=await engine().audit(sourceNode(source,{Type:'Empty'},[accessory]),source);assert.deepEqual(a.missingFields,[]);assert.equal(a.state.modal,true);assert.equal(a.state.leftVisible,true);assert.ok(catalog.targets.find(f=>f.id==='11270:808').variants.some(v=>v.key===a.targetKey));});
test('Stories automatically becomes Modal Empty with close and without progress or extra actions',async()=>{for(const actions of ['Empty','1 Icon','TextAction']){const source=catalog.sources.find(s=>s.name==='NavigationBar / Default'),a=await engine().audit(sourceNode(source,{Type:'Stories',Actions:actions}),source);assert.deepEqual(a.missingFields,[]);assert.equal(a.state.type,'Empty');assert.equal(a.state.modal,true);assert.equal(a.state.leftVisible,true);assert.equal(a.state.actions,'Empty');assert.equal(a.warnings[0].code,'stories-simplified');}});
test('Navbar captures original right icon identities and properties in order',async()=>{for(const count of [1,2]){const source=catalog.sources.find(s=>s.name==='NavigationBar / Default'),glyphs=[];for(let i=0;i<count;i++){const icon=node('INSTANCE','custom-'+i,[],{Size:'m'});icon.getMainComponentAsync=async()=>({key:'icon-'+i});glyphs.push(node('INSTANCE','.Accessory / Glyph',[icon]));}const a=await engine().audit(sourceNode(source,{Type:'Empty',Actions:count+' Icon'+(count===2?'s':'')},[node('FRAME','Glyphs',glyphs)]),source);assert.deepEqual(a.missingFields,[]);assert.equal(a.state.iconMode,'source');assert.deepEqual(a.state.icons.map(x=>x.key),Array.from({length:count},(_,i)=>'icon-'+i));assert.deepEqual(a.state.icons[0].properties,{Size:'m'});}});
test('Toast and unsupported NavigationBar remain unchanged',async()=>{const e=engine(),toast=catalog.sources.find(s=>s.name.trim()==='(n)Toast'),map=catalog.sources.find(s=>s.name.endsWith('/ MapHeader'));await assert.rejects(()=>e.audit(sourceNode(toast,{}),toast),x=>x.code==='toast-no-target');await assert.rejects(()=>e.audit(sourceNode(map,{Type:'Search'}),map),x=>x.code==='navbar-no-direct-target');});

test('unreadable Navbar actions are executable icon followups without a modal',async()=>{
  const source=catalog.sources.find(s=>s.name==='NavigationBar / Default');
  for(const actions of ['1 Icon','2 Icons']){const a=await engine().audit(sourceNode(source,{Type:'Empty',Actions:actions}),source,undefined,{actionIcons:'lg'});assert.deepEqual(a.missingFields,[]);assert.deepEqual(a.manualFields,[]);assert.equal(a.needsIconReplacement,true);assert.equal(a.missingIconCount,actions==='1 Icon'?1:2);assert.ok(a.state.icons.every(i=>i===null));}
});
test('known Navbar icons survive when only the other slot is unreadable',async()=>{
  const source=catalog.sources.find(s=>s.name==='NavigationBar / Default'),icon=node('INSTANCE','Original');icon.getMainComponentAsync=async()=>({key:'original-key'});
  const glyphs=node('FRAME','Glyphs',[node('INSTANCE','.Accessory / Glyph',[icon]),node('INSTANCE','.Accessory / Glyph',[node('VECTOR','Detached')])]);
  const a=await engine().audit(sourceNode(source,{Type:'Empty',Actions:'2 Icons'},[glyphs]),source);assert.deepEqual(a.missingFields,[]);assert.equal(a.missingIconCount,1);assert.equal(a.state.icons[0].key,'original-key');assert.equal(a.state.icons[1],null);
});
test('Navbar Buttons default follows source actions instead of LG library defaults',async()=>{
  const source=catalog.sources.find(s=>s.name==='NavigationBar / Default');
  for(const actions of ['Empty','1 Icon','2 Icons']){const a=await engine().audit(sourceNode(source,{Type:'Empty',Actions:actions}),source);assert.equal(a.targetDefaults['Buttons#9035:0'],actions!=='Empty');}
});
test('hidden source action group and hidden children do not enable Navbar Buttons',async()=>{
  const source=catalog.sources.find(s=>s.name==='NavigationBar / Default');
  for(const hideGroup of [true,false]){const icon=node('INSTANCE','.Accessory / Glyph');icon.visible=hideGroup;const group=node('FRAME','Glyphs',[icon]);group.visible=!hideGroup;
    const a=await engine().audit(sourceNode(source,{Type:'Empty',Actions:'1 Icon'},[group]),source);assert.equal(a.targetDefaults['Buttons#9035:0'],false);assert.equal(a.state.actions,'Empty');assert.equal(a.needsIconReplacement,false);
  }
});
