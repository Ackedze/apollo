const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createReglyphBridge}=require('../../src/skills/reglyph/native');
const {createReglyphClient,pickerRepresentatives,searchText}=require('../../src/skills/reglyph/client');
const p=require('../../src/skills/reglyph/protocol');
function fixture(detection={containers:[],iconViewSets:[]},readReview) {
  const messages=[],events={},storage=new Map(),swaps=[],undoEvents=[];
  let key='old',imports=async value=>({key:value,width:24,height:24,children:[],exportAsync:async()=>new Uint8Array([1])});
  const page={id:'page',type:'PAGE',selection:[],findAllWithCriteria:()=>[]};
  const icon={id:'icon',type:'INSTANCE',name:'Icon',width:24,height:24,parent:page,children:[],getMainComponentAsync:async()=>({key}),exportAsync:async()=>new Uint8Array([1]),swapComponent:target=>{key=target.key;swaps.push(key);undoEvents.push("swap");},resize(w,h){this.width=w;this.height=h;}};
  const frame={id:'frame',name:'Исходный фрейм',type:'FRAME',parent:page,findAllWithCriteria:()=>[icon]};icon.parent=frame;page.selection=[frame];
  const api={currentPage:page,ui:{onmessage:'original'},on:(name,callback)=>{events[name]=callback;},clientStorage:{getAsync:async k=>storage.get(k),setAsync:async(k,value)=>storage.set(k,value)},importComponentByKeyAsync:k=>imports(k),getNodeByIdAsync:async id=>id==='icon'?icon:id==='frame'?frame:null,setCurrentPageAsync:async next=>{api.currentPage=next;},base64Encode:()=>'AQ==',commitUndo(){undoEvents.push('commit');},triggerUndo(){undoEvents.push('undo');key='old';},viewport:{scrollAndZoomIntoView(){}}};
  const catalog={version:1,scenarioId:'default',oldIcons:[{key:'old',name:'Old'}],newIcons:[{key:'new',name:'New',familyId:'new',width:24,height:24}],mappings:[{oldKey:'old',newKey:'new'}]};
  const catalogs={default:catalog,services:Object.assign({},catalog,{scenarioId:'services',newIcons:[{key:'logo',name:'Logo'}],mappings:[{oldKey:'old',newKey:'logo'}]})};
  let changed=0,notify=()=>{};
  const bridge=createReglyphBridge({api,catalogs,detection,readReview,post:value=>{messages.push(value);notify(value);},onMutation:()=>changed++});
  let sequence=0,revision=0;
  const context=(platform='iOS',channelId='b2b')=>bridge.accept({type:'reglyph-context',schemaVersion:p.SCHEMA,revision:++revision,context:{channelId,pickerLabel:platform}});
  const request=(operation,payload={})=>new Promise(resolve=>{
    const requestId='reglyph-test-'+(++sequence);notify=value=>{if(value.type==='reglyph-result'&&value.requestId===requestId)resolve(value);};
    bridge.accept({type:'reglyph-request',schemaVersion:p.SCHEMA,requestId,revision,operation,payload});
  });
  return {api,icon,frame,bridge,catalogs,messages,swaps,undoEvents,context,request,changed:()=>changed,setImports:fn=>{imports=fn;}};
}
test('same ABM implementation works on iOS and Android without replacing the Apollo message handler',async()=>{
  for(const platform of ['iOS','Android']){
    const f=fixture();f.context(platform);await f.request('scan');assert.equal(f.swaps.length,0);
    await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});
    assert.deepEqual(f.swaps,['new']);assert.equal(f.changed(),1);assert.equal(f.api.ui.onmessage,'original');assert.equal(f.bridge.busy(),false);
    assert.deepEqual(f.messages.findLast(message=>message.event?.type==='done').event.completedIds,['icon']);
  }
});
test('MobileWeb and Desktop outside b2b cannot scan or mutate',async()=>{
  for(const [platform,channel] of [['Desktop','b2c'],['MobileWeb','b2b']]){
    const f=fixture();f.context(platform,channel);assert.match((await f.request('scan')).error,/Desktop в канале b2b/);
    assert.match((await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]})).error,/Desktop в канале b2b/);assert.deepEqual(f.swaps,[]);
  }
});

function desktopFixture(sizes,readReview) {
  const f=fixture(undefined,readReview), set=key=>({key,type:'COMPONENT_SET'});
  const iconView=set('f188fb1de981b2f32966f4844a4b10cffdb81c35');
  const contentSet=set('913a526e98f177533ca3e4495d6658d0120e6afe');
  contentSet.componentPropertyDefinitions={Size:{variantOptions:['16','20','20 (glyph-26)','24','40']}};
  const records=[], writes=[];
  const icons=[
    {key:'new20',name:'New at 20',familyId:'same-family',width:20,height:20,properties:{Style:'Line',Color:'False'}},
    {key:'new24',name:'New at 24',familyId:'same-family',width:24,height:24,properties:{Style:'Line',Color:'False'}},
    {key:'wrong20',name:'Solid at 20',familyId:'same-family',width:20,height:20,properties:{Style:'Solid',Color:'False'}},
    {key:'alternative20',name:'Alternative at 20',familyId:'different-family',width:20,height:20,properties:{Style:'Line',Color:'False'}}
  ];
  f.catalogs.default.newIcons=icons;
  f.catalogs.default.mappings=[{oldKey:'old',newKey:'new24'}];
  f.catalogs.services.oldIcons=[];f.catalogs.services.mappings=[];
  const components = new Map(icons.concat([{key:'old'},{key:'placeholder'}]).map(entry=>[entry.key,Object.assign({id:'component-'+entry.key,children:[],exportAsync:async()=>new Uint8Array([1])},entry)]));
  f.setImports(async key=>components.get(key));
  const glyph26Size='20 (glyph-26)', icon20='icon-20#145953:0', icon16='Icon 16#448:13', icon24='Icon 24#448:2';
  const nodes=new Map([['icon',f.icon],['frame',f.frame]]);
  for (const size of sizes) {
    const id = String(records.length);
    const spec = { fail:false };
    const outerSize=size==='16'?32:128;
    const slotSize=size==='16'?16:80;
    const owner={id:'owner'+id,type:'INSTANCE',parent:f.frame,x:0,y:0,width:outerSize,height:outerSize,
      componentProperties:{Size:{value:String(outerSize)}},getMainComponentAsync:async()=>({parent:iconView})};
    const values={Size:{type:'VARIANT',value:size},Type:{type:'VARIANT',value:'Icon'}};
    const binding=()=>values.Size.value===glyph26Size?icon20:Number(values.Size.value)>20?icon24:icon16;
    for (const prop of [icon20,icon16,icon24]) values[prop]={type:'INSTANCE_SWAP',value:'component-placeholder'};
    values[binding()].value='component-old';
    const slot={id:'content'+id,type:'INSTANCE',parent:owner,width:slotSize,height:slotSize,x:(outerSize-slotSize)/2,y:(outerSize-slotSize)/2,componentProperties:values,
      getMainComponentAsync:async()=>({parent:contentSet}),findAllWithCriteria:()=>[spec.glyph],
      setProperties(patch) {
        writes.push([id,patch]);
        if (Object.values(patch).includes('component-new20') && spec.fail) throw Error('Не удалось задать icon-20');
        if (Object.hasOwn(patch,'Size')) {
          // A variant switch recreates the leaf and drops the old override.
          values.Size.value=patch.Size;values[binding()].value='component-placeholder';
          nodes.delete(spec.glyph.id);newGlyph();
          if (spec.resizeOwner) owner.width=patch.Size===glyph26Size?outerSize+4:outerSize;
        }
        for (const prop of [icon20,icon16,icon24]) if (Object.hasOwn(patch,prop)) values[prop].value=patch[prop];
      }
    };
    function newGlyph() {
      const prop=binding();
      spec.glyph={id:'glyph'+id+':'+values.Size.value,name:'Glyph',type:'INSTANCE',width:20,height:20,parent:slot,children:[],
        componentPropertyReferences:{mainComponent:prop},exportAsync:async()=>new Uint8Array([1]),
        getMainComponentAsync:async()=>components.get(values[prop].value.replace('component-','')),
        swapComponent(){throw Error('Desktop must use the active Content property');}};
      nodes.set(spec.glyph.id,spec.glyph);
    }
    newGlyph();
    nodes.set(owner.id,owner);nodes.set(slot.id,slot);
    records.push(Object.assign(spec,{slot,owner,binding}));
  }
  f.api.getNodeByIdAsync=async id=>nodes.get(id);
  f.frame.findAllWithCriteria=()=>[f.icon,...records.flatMap(record=>[record.owner,record.slot,record.glyph])];
  f.context('Desktop');
  const scan=async()=>{const from=f.messages.length;await f.request('scan');const event=f.messages.slice(from).find(m=>m.event?.type==='scan')?.event;assert.ok(event);return event.rows;};
  const replace=rows=>f.request('replace',{choices:rows.map(({rowId,oldKey,newKey})=>({rowId,oldKey,newKey}))});
  return Object.assign(f,{icons,records,writes,scan,replace,result:()=>f.messages.findLast(m=>m.event?.type==='done')?.event});
}

test('Desktop IconView uses nested Content Size for all three branches through scan and replace',async()=>{
  const f=desktopFixture(['20','20 (glyph-26)','16','40']);
  const rows=await f.scan();
  assert.deepEqual(rows.map(r=>r.newKey),['new20','new20','new20','new24']);
  assert.deepEqual(f.writes,[]);
  await f.replace(rows);
  assert.deepEqual(f.writes,[
    ['0',{Size:'20 (glyph-26)'}],['0',{'icon-20#145953:0':'component-new20'}],
    ['1',{'icon-20#145953:0':'component-new20'}],
    ['2',{Size:'20 (glyph-26)'}],['2',{'icon-20#145953:0':'component-new20'}],
    ['3',{'Icon 24#448:2':'component-new24'}]
  ]);
  assert.deepEqual(f.result().completedIds,rows.map(r=>r.ids[0]));
  assert.equal(f.result().replaced,4);
  for (const [index,record] of f.records.entries()) {
    assert.equal((await record.glyph.getMainComponentAsync()).key,rows[index].newKey);
    const expectedBounds=index===2?[32,32,8,8,16,16]:[128,128,24,24,80,80];
    assert.deepEqual([record.owner.width,record.owner.height,record.slot.x,record.slot.y,record.slot.width,record.slot.height],expectedBounds);
  }
  assert.deepEqual(await f.scan(),[]);
});

test('Desktop IconView skips unavailable Content variants at scan and rechecks them before writing',async()=>{
  const f=desktopFixture(['16','20','40']);
  const [small,medium]=f.records;
  const family=(await small.slot.getMainComponentAsync()).parent;
  const initial=await f.scan();
  assert.equal(initial.length,3);
  family.componentPropertyDefinitions.Size.variantOptions=['16','20','24','40'];
  for(const record of [small,medium])delete record.slot.componentProperties['icon-20#145953:0'];
  await f.replace([initial[0]]);
  assert.deepEqual(f.writes,[]);
  assert.deepEqual(f.undoEvents,[]);
  const rows=await f.scan();
  assert.deepEqual(rows.map(row=>[row.rowId,row.newKey]),[['glyph2:40','new24']]);
  await f.replace(rows);
  assert.deepEqual(f.writes,[['2',{'Icon 24#448:2':'component-new24'}]]);
});

test('Desktop preserves fixed CorporateSystemMessage graphics and migrates the editable Base graphic',async()=>{
  const views=['Base','Error','Empty','Progress','No adaptive','Error','Error'];
  const f=desktopFixture(views.map(()=>'40'));
  const corp='985497c1f5a102a52e4d4dc40b6953303db72f8e';
  const systemMessage='2d5fd9a8fd9cf6f63eaa20cb1db7cf1a41095595';
  for (const [index,view] of views.entries()) {
    const root={id:'system-root'+index,type:'INSTANCE',parent:f.frame,variantProperties:{View:view},
      getMainComponentAsync:async()=>({parent:{type:'COMPONENT_SET',key:index===5?'other-family':corp}})};
    const wrapper={id:'system-view'+index,type:'INSTANCE',parent:root,getMainComponentAsync:async()=>({key:'view-wrapper'})};
    f.records[index].owner.parent={id:'system-content'+index,type:'INSTANCE',parent:wrapper,
      getMainComponentAsync:async()=>({key:index===6?'other-content':systemMessage})};
  }
  const rows=await f.scan();
  assert.deepEqual(rows.map(r=>[r.desktopContent.ownerId,r.newKey]),[
    ['owner0','new24'],['owner5','new24'],['owner6','new24']
  ]);
  await f.replace(rows);
  assert.equal(f.result().replaced,3);
  assert.deepEqual(f.writes.map(([id])=>id),['0','5','6']);
  assert.deepEqual(await f.scan(),[]);
});

test('Desktop preserves fixed ResultScreen graphics and migrates icons outside its graphic slot',async()=>{
  const views=['Success','Warning','Error','Success','Error'];
  const f=desktopFixture(views.map(()=>'40'));
  const resultSet='bbdbef1d2e22dcd4138bff4f58e609ad8d5d7302';
  const resultBody='cd63daaa121c06a5bdeeb5193c81ed0d87476e34';
  for (const [index,view] of views.entries()) {
    const root={id:'result-root'+index,type:'INSTANCE',parent:f.frame,variantProperties:{View:view},
      getMainComponentAsync:async()=>({parent:{type:'COMPONENT_SET',key:index===4?'other-family':resultSet}})};
    f.records[index].owner.parent={id:'result-body'+index,type:'INSTANCE',parent:root,
      getMainComponentAsync:async()=>({key:index===3?'other-content':resultBody})};
  }
  const rows=await f.scan();
  assert.deepEqual(rows.map(r=>[r.desktopContent.ownerId,r.newKey]),[
    ['owner3','new24'],['owner4','new24']
  ]);
  await f.replace(rows);
  assert.equal(f.result().replaced,2);
  assert.deepEqual(f.writes.map(([id])=>id),['3','4']);
  assert.deepEqual(await f.scan(),[]);
});

test('Desktop TitleView leaves Neurohelper artwork to the library and still migrates editable icons',async()=>{
  const {desktopIconSlot}=require('../../src/skills/reglyph/desktop-icon-slots');
  const {records}=desktopFixture(['24','24','24','24','20']);
  const title={type:'INSTANCE',main:{parent:{type:'COMPONENT_SET',key:'b4cd3e21d108962a24b75aec2de71fba0672d63f'}},
    variantProperties:{Type:'Neurohelper'}};
  const helperFamily={type:'COMPONENT_SET',key:'0bdb7604e06d6f7f829940a1b212cb983bee4887'};
  const helper=(key,state)=>({type:'INSTANCE',parent:title,main:{key,parent:helperFamily},
    variantProperties:{State:state}});
  const readMain=node=>node.main || node.getMainComponentAsync?.();
  const states=[
    ['Onboarding','5f1b5ac203288140a7cd14af229f2612388ab434'],
    ['Default','2ad3305f7675013beda736c6a4b5a92aba280873'],
    ['Hover','20de6d7648f0ece1c1611f65b66e2e1b91a3561b']
  ];
  for (const [index,[state,key]] of states.entries()){
    records[index].owner.parent=helper(key,state);
    assert.equal(await desktopIconSlot(records[index].glyph,readMain),null);
  }
  records[3].owner.parent=helper('different-component','Default');
  assert.equal((await desktopIconSlot(records[3].glyph,readMain)).targetSize,24);
  records[4].owner.parent={type:'INSTANCE',main:{key:'unrelated-addon'},parent:title};
  const editable=await desktopIconSlot(records[4].glyph,readMain);
  assert.deepEqual([editable.targetVariant,editable.targetSize],['20 (glyph-26)',20]);

  const hint={type:'INSTANCE',main:{key:'79120802642e54163a042942dbdd7f9737ff696a'},parent:helper(states[0][1],'Onboarding')};
  const button={id:'close',type:'INSTANCE',parent:hint,main:{parent:{
    type:'COMPONENT_SET',key:'b59ba5bac0783413f28fec8ca8888520fa66df6a'}}};
  const binding='Icon-16#145:0';
  const slot={id:'close-icon',type:'INSTANCE',parent:button,main:{parent:{
    type:'COMPONENT_SET',key:'f0785570ddd700bd5df6b5397f102330e569d63e',
    componentPropertyDefinitions:{Type:{variantOptions:['Icon 16','icon-20']}}}},
    componentProperties:{Type:{value:'Icon 16'},[binding]:{type:'INSTANCE_SWAP'}}};
  const icon={parent:slot,componentPropertyReferences:{mainComponent:binding}};
  assert.equal(await desktopIconSlot(icon,readMain),null);
  hint.parent=helper(states[1][1],'Default');
  assert.equal((await desktopIconSlot(icon,readMain)).targetSize,20);
});

test('Desktop FilterCompanySelect reserves its search icon and keeps ordinary Input addons eligible',async()=>{
  const {desktopIconSlot,desktopTarget}=require('../../src/skills/reglyph/desktop-icon-slots');
  const {icons}=desktopFixture([]);
  const single='7a0f566e36767d14d873e7ed22295ac0ac86fa69', multi='9bbdaba3506afbeb7f9401f4b9dae231bb49dda2';
  const headerKey='482a29ac641d2823914c3e7c66044054b3a42c95';
  const binding='Instance#29:463';
  const set=key=>({type:'COMPONENT_SET',key});
  async function match(rootKey,open,header=headerKey){
    const root={type:'INSTANCE',main:{parent:set(rootKey)},variantProperties:{Open:open}};
    const headerContent={type:'INSTANCE',parent:root,main:{key:header}};
    const field={id:'input',type:'INSTANCE',parent:rootKey?headerContent:null,
      main:{parent:set('ef458e5f86b2e18e6f2ff21e21018f6c4ae85b0d')},componentProperties:{Size:{value:'48'}}};
    const slot={id:'left',type:'INSTANCE',parent:field,main:{parent:set('3f7776ef49fac652200db185237d50ec96ef6253')},
      width:24,height:24,componentProperties:{Type:{value:'IconSecondary'},[binding]:{type:'INSTANCE_SWAP'}}};
    const icon={parent:slot,componentPropertyReferences:{mainComponent:binding}};
    return desktopIconSlot(icon,async node=>node.main);
  }
  assert.equal(await match(single,'True'),null);
  assert.equal(await match(multi,'True'),null);

  for(const slot of [
    await match(null),await match('other-select','True'),await match(single,'False'),
    await match(multi,'True','different-header')
  ]){
    assert.equal(slot.component,'Input');
    assert.equal(slot.targetSize,24);
    assert.equal(desktopTarget(icons[1],icons,slot),'new24');
  }
});

test('Desktop TableBulkActions preserves the fixed amount-slider arrows only in their sum-row preset',async()=>{
  const {desktopIconSlot}=require('../../src/skills/reglyph/desktop-icon-slots');
  const sumRow='74ec63fc5f15a3370064a7e7a1260c2da923790e';
  const sliderKeys=[
    'f729ecf268debe9ea53d681735884109a9286977',
    'bef26f1b44a6b8143768a20c20d1511f4385eb3e',
    '79cf64afe096e68a5c8c30f60512e21a712bdea9'
  ];
  const binding='Icon-24#13:0';
  const set=key=>({type:'COMPONENT_SET',key});
  const readMain=async node=>node.main;
  function arrow(sliderKey,rowKey,amount){
    const row={type:'INSTANCE',main:{parent:set(rowKey)},variantProperties:{Amount:amount}};
    const slider={type:'INSTANCE',main:{key:sliderKey},parent:rowKey?row:null};
    const owner={id:'owner',type:'INSTANCE',parent:sliderKey?slider:null,
      main:{parent:set('28e69a0b209fb9f1346327ea411878405efdb226')}};
    const slot={id:'icon',type:'INSTANCE',parent:owner,width:24,height:24,
      main:{parent:set('f0785570ddd700bd5df6b5397f102330e569d63e')},
      componentProperties:{Type:{value:'Icon 24'},[binding]:{type:'INSTANCE_SWAP'}}};
    return {parent:slot,componentPropertyReferences:{mainComponent:binding}};
  }
  for(const key of sliderKeys){
    assert.equal(await desktopIconSlot(arrow(key,sumRow,'slider'),readMain),null);
  }
  for(const control of [arrow(null),arrow('unrelated-slider',sumRow,'slider'),
    arrow(sliderKeys[0],'other-row','slider'),arrow(sliderKeys[0],sumRow,'multiple')]){
    const slot=await desktopIconSlot(control,readMain);
    assert.deepEqual([slot.component,slot.targetSize],['IconButton',24]);
  }
});

test('Desktop Calendar preserves source arrows for their own slots and keeps overrides eligible',async()=>{
  const {desktopIconSlot}=require('../../src/skills/reglyph/desktop-icon-slots');
  const headers=[
    ['856e86cf60fd0c61e27ed1baa6eb4ccdb0e3dadb','1766b26f79f9383b33c6217578943402bedcc3c5'],
    ['c5173d432aa2085be535b093cd051cc831b2dbf7','863eb1b1059b50d8ae537a9bb9a2340ea66eb818']
  ];
  const left=['Left#208:0','57577d09c370a86a90f409dc3b170cde74054e22'];
  const right=['Right#208:3','2df39aeef707187ef0d0569610822af1c2e7b847'];
  const binding='Icon 24#13:0';
  const set=key=>({type:'COMPONENT_SET',key});
  function match([calendarKey,headerKey],preset,[visibility,source],property=binding) {
    const calendar={type:'INSTANCE',main:{parent:set(calendarKey)},variantProperties:{Configutation:preset}};
    const header={type:'INSTANCE',parent:calendar,main:{key:headerKey}};
    const owner={id:'button',type:'INSTANCE',parent:header,componentPropertyReferences:{visible:visibility},
      main:{parent:set('28e69a0b209fb9f1346327ea411878405efdb226')}};
    const slot={id:'icon',type:'INSTANCE',parent:owner,main:{parent:set('f0785570ddd700bd5df6b5397f102330e569d63e')},
      componentProperties:{Type:{value:'Icon 24'},[property]:{type:'INSTANCE_SWAP'}}};
    return desktopIconSlot({type:'INSTANCE',parent:slot,main:{key:source},componentPropertyReferences:{mainComponent:property}},
      async node=>node.main);
  }

  for(const header of headers){
    for(const preset of ['Day','Year','Month']){
      for(const arrow of [left,right])assert.equal(await match(header,preset,arrow),null);
    }
    for(const icon of [[left[0],'question-circle'],[left[0],right[1]],['Unrelated#7:3',left[1]]]){
      const slot=await match(header,'Day',icon);
      assert.deepEqual([slot.component,slot.targetProperty,slot.targetSize],['IconButton',binding,24]);
    }
  }

  assert.ok(await match(['other-calendar',headers[0][1]],'Day',left));
  assert.ok(await match([headers[0][0],'other-header'],'Day',left));
  assert.ok(await match(headers[0],'Day',left,'Icon-24#13:0'));
});

test('Desktop preserves fixed ColumnControl chevrons in both states of a table head cell',async()=>{
  const {desktopIconSlot}=require('../../src/skills/reglyph/desktop-icon-slots');
  const headCell='6968c89343b210b7e5071d4d6ac6e7bd29576dc6';
  const columnControls=[
    '1c99ac8b9a0fc93def75c3d12d0325f8d6bebba1',
    '1a81081e151798ab4aaf2508e4d983b14ad04ec1'
  ];
  const binding='Icon-16#145:0';
  const set=key=>({type:'COMPONENT_SET',key});
  const readMain=async node=>node.main;
  function arrow(controlKey,headCellKey,skeleton){
    const head={type:'INSTANCE',main:{parent:set(headCellKey)},variantProperties:{Skeleton:skeleton}};
    const control={type:'INSTANCE',main:{key:controlKey},parent:headCellKey?head:null};
    const owner={id:'owner',type:'INSTANCE',parent:controlKey?control:null,
      main:{parent:set('28e69a0b209fb9f1346327ea411878405efdb226')}};
    const slotSet=set('f0785570ddd700bd5df6b5397f102330e569d63e');
    slotSet.componentPropertyDefinitions={Type:{variantOptions:['Icon 16','icon-20']}};
    const slot={id:'icon',type:'INSTANCE',parent:owner,
      main:{parent:slotSet},componentProperties:{Type:{value:'Icon 16'},[binding]:{type:'INSTANCE_SWAP'}}};
    return {parent:slot,componentPropertyReferences:{mainComponent:binding}};
  }
  for(const key of columnControls){
    assert.equal(await desktopIconSlot(arrow(key,headCell,'false'),readMain),null);
  }
  for(const control of [arrow(null),arrow('other-control',headCell,'false'),
    arrow(columnControls[0],'other-cell','false'),arrow(columnControls[0],headCell,'true')]){
    const slot=await desktopIconSlot(control,readMain);
    assert.deepEqual([slot.component,slot.targetVariant,slot.targetSize],['IconButton','icon-20',20]);
  }
});

test('Desktop does not overwrite a missing, forged, or changed Content replacement',async()=>{
  const missing=desktopFixture(['20','40']);
  missing.icons.splice(0,1);
  const rows=await missing.scan();
  assert.deepEqual(rows.map(r=>r.newKey),['','new24']);
  await missing.replace(rows);
  assert.deepEqual(missing.writes,[['1',{'Icon 24#448:2':'component-new24'}]]);
  assert.equal(missing.result().skipped,1);
  const changed=desktopFixture(['20']);
  const [row]=await changed.scan();
  await changed.replace([Object.assign({},row,{newKey:'new24'})]);assert.deepEqual(changed.writes,[]);
  changed.records[0].slot.componentProperties.Size.value='16';
  await changed.replace([row]);assert.deepEqual(changed.writes,[]);
  assert.match(changed.messages.findLast(m=>m.event?.type==='error').event.text,/Слот IconView изменился/);
});

test('Desktop accepts a manually selected catalogue target of the required size',async()=>{
  const f=desktopFixture(['16']);
  const [row]=await f.scan();
  await f.replace([Object.assign({},row,{newKey:'alternative20'})]);
  assert.equal(f.result().replaced,1);
  assert.deepEqual(f.writes,[['0',{Size:'20 (glyph-26)'}],['0',{'icon-20#145953:0':'component-alternative20'}]]);
  assert.equal((await f.records[0].glyph.getMainComponentAsync()).key,'alternative20');
});

test('Desktop restores legacy Content Size and the installed source glyph when the new swap fails',async()=>{
  for (const size of ['16','20']) {
    const f=desktopFixture([size]);
    const rows=await f.scan();
    f.records[0].fail=true;
    await f.replace(rows);
    assert.equal(f.result().replaced,0);assert.equal(f.result().failed,1);
    assert.deepEqual(f.writes,[
      ['0',{Size:'20 (glyph-26)'}],['0',{'icon-20#145953:0':'component-new20'}],
      ['0',{Size:size}],['0',{'Icon 16#448:13':'component-old'}]
    ]);
    assert.equal((await f.records[0].glyph.getMainComponentAsync()).key,'old');
    assert.equal(f.records[0].slot.componentProperties.Size.value,size);
  }
});

test('Desktop rolls back a Size 16 replacement if the outer IconView changes size',async()=>{
  const f=desktopFixture(['16']);
  const [record]=f.records;
  record.resizeOwner=true;
  await f.replace(await f.scan());
  assert.equal(f.result().replaced,0);
  assert.equal(f.result().failed,1);
  assert.equal(record.owner.width,32);
  assert.equal(record.slot.componentProperties.Size.value,'16');
  assert.equal((await record.glyph.getMainComponentAsync()).key,'old');
});

test('Desktop Button changes visible standard Addons to the matching Line glyph',async()=>{
  const f=desktopFixture([]);
  const defaultButton='f9979d6cc8598aec25f721e0a45b7eef2eeb0088';
  const invertedButton='5781a924d5b55813fab42082574f06e463eebd80';
  const corporateButton='0ec969ab700db8f0257403ebb2ad3c893646814a';
  const addonSet={type:'COMPONENT_SET',key:'f33ce04b0651b062f10be88deab065ba67bf7171'};
  const compactAddonSet={type:'COMPONENT_SET',key:'24e2f4ddddc89ef024f8f1ef3f4bc51a0e5eac68'};
  const property='Icon-24#13:0';
  const icon16='Icon-16#39632:1', icon20='Icon-20#119275:0';
  f.icons.push({key:'default24',name:'Default at 24',familyId:'same-family',width:24,height:24,properties:{Style:'Default',Color:'False'}});
  f.catalogs.default.mappings[0].newKey='default24';
  const nodes=new Map(), slotsById=new Map();
  let failCompact=true;
  function addButton(size, family, index, slots) {
    const owner={id:'button'+index,type:'INSTANCE',parent:f.frame,x:0,y:0,width:154,height:Number(size),
      componentProperties:{Size:{value:size}},getMainComponentAsync:async()=>({parent:{type:'COMPONENT_SET',key:family}})};
    nodes.set(owner.id,owner);
    for (const [side,type,visible,hasIcon20=true] of slots) {
      const id=owner.id+side;
      const wrapper={type:'FRAME',visible,parent:owner};
      const paint={type:'BOOLEAN_OPERATION',parent:null,fills:[{type:'SOLID',color:{r:0.4,g:0.2,b:0.1}}],children:[]};
      const compact=type==='Icon-16', legacyProperty=compact?icon16:property, slotSize=compact?16:24;
      const family=compact?Object.assign({},compactAddonSet,{componentPropertyDefinitions:{
        Type:{variantOptions:hasIcon20?['Icon-16','Icon-20']:['Icon-16']}
      }}):addonSet;
      const props={Type:{value:type},[legacyProperty]:{type:'INSTANCE_SWAP',value:'component-old'}};
      if (compact && hasIcon20) props[icon20]={type:'INSTANCE_SWAP',value:'component-placeholder'};
      const activeProperty=()=>props.Type.value==='Icon-20'?icon20:legacyProperty;
      let glyph;
      const slot={id,type:'INSTANCE',parent:wrapper,x:0,y:0,width:slotSize,height:slotSize,componentProperties:props,
        getMainComponentAsync:async()=>({parent:family}),findAllWithCriteria:()=>[glyph],
        setProperties(patch){
          f.writes.push([id,patch]);
          if (failCompact && id==='button5left' && patch[icon20]==='component-new20') throw Error('Could not swap Icon-20');
          if (patch.Type) {
            props.Type.value=patch.Type;
            props[activeProperty()].value='component-placeholder';
            nodes.delete(glyph.id);
            createGlyph();
          }
          for (const key of Object.keys(patch)) if (key!=='Type') props[key].value=patch[key];
        }};
      function createGlyph() {
        const binding=activeProperty(), size=binding===icon20?20:slotSize;
        const glyphId=id+'glyph'+(binding===icon20?'-20':'');
        glyph={id:glyphId,name:'Glyph',type:'INSTANCE',width:size,height:size,children:[],parent:paint,
          componentPropertyReferences:{mainComponent:binding},
          getMainComponentAsync:async()=>({id:props[binding].value,key:props[binding].value.replace('component-','')}),
          exportAsync:async()=>new Uint8Array([1])};
        paint.children=[glyph];nodes.set(glyph.id,glyph);
      }
      paint.parent=slot;createGlyph();nodes.set(id,slot);slotsById.set(id,slot);
    }
  }
  const visibleIcon=side=>[side,'Icon-24',true];
  addButton('48',defaultButton,0,[visibleIcon('left'),visibleIcon('right')]);
  addButton('56',invertedButton,1,[visibleIcon('left'),['right','Icon-24',false]]);
  addButton('64',defaultButton,2,[visibleIcon('left'),['right','Spinner',true]]);
  addButton('72',invertedButton,3,[visibleIcon('right')]);
  addButton('56',corporateButton,8,[visibleIcon('left'),['right','Icon-24',false]]);
  addButton('32',defaultButton,4,[['left','Icon-16',true],['right','Icon-16',false]]);
  addButton('40',invertedButton,5,[['left','Icon-16',true]]);
  addButton('48','other-button',6,[visibleIcon('left')]);
  addButton('32',defaultButton,7,[['left','Icon-16',true,false]]);
  const read=f.api.getNodeByIdAsync;
  f.api.getNodeByIdAsync=async id=>nodes.get(id) || read(id);
  f.frame.findAllWithCriteria=()=>Array.from(slotsById.values()).flatMap(slot=>slot.findAllWithCriteria());
  const expected=['button0left','button0right','button1left','button2left','button3right','button8left'];
  const rows=await f.scan();
  assert.deepEqual(rows.map(row=>[row.rowId,row.newKey]),[
    ...expected.map(id=>[id+'glyph','new24']),['button4leftglyph','new20'],['button5leftglyph','new20']
  ]);
  await f.replace([Object.assign({},rows[0],{newKey:'default24'})]);
  await f.replace([Object.assign({},rows[5],{newKey:'wrong20'})]);
  assert.deepEqual(f.writes,[]);
  await f.replace(rows);
  assert.equal(f.result().replaced,expected.length+1);
  assert.equal(f.result().failed,1);
  assert.deepEqual(f.writes,[
    ...expected.map(id=>[id,{[property]:'component-new24'}]),
    ['button4left',{Type:'Icon-20'}],['button4left',{[icon20]:'component-new20'}],
    ['button5left',{Type:'Icon-20'}],['button5left',{[icon20]:'component-new20'}],
    ['button5left',{Type:'Icon-16'}],['button5left',{[icon16]:'component-old'}]
  ]);
  const upgraded=slotsById.get('button4left');
  assert.deepEqual([upgraded.width,upgraded.height,upgraded.componentProperties.Type.value],[16,16,'Icon-20']);
  const remaining=await f.scan();
  assert.deepEqual(remaining.map(row=>row.rowId),['button5leftglyph']);
  failCompact=false;
  await f.replace(remaining);
  assert.equal(f.result().replaced,1);
  assert.deepEqual(await f.scan(),[]);
});

test('Desktop IconButton uses the visible Icon type independently of the outer size',async()=>{
  const f=desktopFixture([]);
  const desktop='28e69a0b209fb9f1346327ea411878405efdb226';
  const inverted='b59ba5bac0783413f28fec8ca8888520fa66df6a';
  const icon24='Icon-24#13:0', icon20='Icon-20#119627:0', icon16='Icon-16#145:0';
  const calendarIcon24='Icon 24#13:0';
  const bindings=new Map([['Icon 16',icon16],['icon-20',icon20]]);
  const slotFamily={type:'COMPONENT_SET',key:'f0785570ddd700bd5df6b5397f102330e569d63e',
    componentPropertyDefinitions:{Type:{variantOptions:['Icon 24','Icon 16','icon-20','Spinner 16']}}};
  const nodes=new Map(), slots=[];
  const inputs=[
    ['Icon 24',desktop,'old'],['icon-20',inverted,'old'],['Icon 16',desktop,'old'],
    ['icon-20',desktop,'new20'],['Spinner 16',desktop,'old'],
    ['Icon 16','dcb21d955300bfad6b7a4ea275cdd08fe121825e','old'],
    ['Icon 24',inverted,'old'],['Icon 16',inverted,'old'],
    ['Icon 24',desktop,'old',calendarIcon24]
  ];
  for (const [index,[type,set,source,icon24Property=icon24]] of inputs.entries()) {
    const owner={id:'icon-button'+index,type:'INSTANCE',parent:f.frame,x:0,y:0,width:24,height:24,
      componentProperties:{Size:{value:'24'}},getMainComponentAsync:async()=>({parent:{type:'COMPONENT_SET',key:set}})};
    const size=type==='Icon 24'?24:16;
    const props={Type:{type:'VARIANT',value:type}};
    for (const property of [icon24Property,...bindings.values()]) props[property]={type:'INSTANCE_SWAP',value:'component-placeholder'};
    const active=()=>bindings.get(props.Type.value) || icon24Property;
    props[active()].value='component-'+source;
    let glyph;
    const slot={id:'icon-button-slot'+index,type:'INSTANCE',parent:owner,x:(24-size)/2,y:(24-size)/2,width:size,height:size,
      componentProperties:props,getMainComponentAsync:async()=>({parent:slotFamily}),findAllWithCriteria:()=>[glyph],
      setProperties(patch){
        f.writes.push([index,patch]);
        if (patch.Type) {
          props.Type.value=patch.Type;
          props[active()].value='component-placeholder';
          nodes.delete(glyph.id);createGlyph();
        } else props[active()].value=patch[active()];
      }};
    function createGlyph() {
      const property=active();
      glyph={id:'icon-button-glyph'+index+':'+props.Type.value,type:'INSTANCE',name:'Glyph',parent:slot,children:[],
        componentPropertyReferences:{mainComponent:property},
        getMainComponentAsync:async()=>({id:props[property].value,key:props[property].value.replace('component-','')}),
        exportAsync:async()=>new Uint8Array([1])};
      nodes.set(glyph.id,glyph);
    }
    createGlyph();nodes.set(slot.id,slot);nodes.set(owner.id,owner);slots.push(slot);
  }
  const read=f.api.getNodeByIdAsync;
  f.api.getNodeByIdAsync=async id=>nodes.get(id) || read(id);
  f.frame.findAllWithCriteria=()=>slots.flatMap(s=>s.findAllWithCriteria());
  const rows=await f.scan();
  assert.deepEqual(rows.map(r=>[r.rowId,r.newKey]),[
    ['icon-button-glyph0:Icon 24','new24'],['icon-button-glyph1:icon-20','new20'],['icon-button-glyph2:Icon 16','new20'],
    ['icon-button-glyph6:Icon 24','new24'],['icon-button-glyph7:Icon 16','new20'],
    ['icon-button-glyph8:Icon 24','new24']
  ]);
  await f.replace(rows);
  assert.equal(f.result().replaced,6);
  assert.deepEqual(f.writes,[
    [0,{[icon24]:'component-new24'}],[1,{[icon20]:'component-new20'}],
    [2,{Type:'icon-20'}],[2,{[icon20]:'component-new20'}],
    [6,{[icon24]:'component-new24'}],[7,{Type:'icon-20'}],[7,{[icon20]:'component-new20'}],
    [8,{[calendarIcon24]:'component-new24'}]
  ]);
  assert.deepEqual(await f.scan(),[]);
});

test('Desktop Status migrates only supported icon addons on sizes 32 and 40',async()=>{
  const f=desktopFixture([]);
  const status={type:'COMPONENT_SET',key:'349af184bee87341370ef007d5e8189c51bd31ff'};
  const addon={type:'COMPONENT_SET',key:'03b4cfeb463b9bc0f6622665704550ed5f322be3',
    componentPropertyDefinitions:{Type:{variantOptions:['Icon 16','Icon 20','SwapMe','Spinner 16']}}};
  const legacy='Icon 16#39632:1', modern='icon-20#145981:1';
  const nodes=new Map(), glyphs=[];
  const cases=[
    ['32','Icon 16',legacy,true],['40','Icon 20',modern,true],
    ['40','Icon 16',legacy,false],['20','Icon 16',legacy,true],['24','Icon 20',modern,true],
    ['32','SwapMe',legacy,true],['40','Spinner 16',legacy,true]
  ];
  for (const [index,[size,type,property,visible]] of cases.entries()) {
    const owner={id:'status'+index,type:'INSTANCE',parent:f.frame,width:93,height:Number(size),
      componentProperties:{Size:{type:'VARIANT',value:size}},getMainComponentAsync:async()=>({parent:status})};
    const properties={Type:{type:'VARIANT',value:type},
      [legacy]:{type:'INSTANCE_SWAP',value:'component-placeholder'},
      [modern]:{type:'INSTANCE_SWAP',value:'component-placeholder'}};
    properties[property].value='component-old';
    const slot={id:'status-addon'+index,type:'INSTANCE',parent:owner,visible,x:8,y:8,width:16,height:16,
      componentProperties:properties,getMainComponentAsync:async()=>({parent:addon}),
      findAllWithCriteria:()=>[glyph],setProperties(patch){
        f.writes.push([index,patch]);
        if (patch.Type) {
          properties[modern].value='component-placeholder';
          glyph.componentPropertyReferences.mainComponent=modern;
        }
        for (const [name,value] of Object.entries(patch)) properties[name].value=value;
      }};
    const glyph={id:'status-glyph'+index,type:'INSTANCE',name:'Glyph',parent:slot,children:[],
      componentPropertyReferences:{mainComponent:property},getMainComponentAsync:async()=>{
        const id=properties[glyph.componentPropertyReferences.mainComponent].value;
        return {id,key:id.replace('component-','')};
      },exportAsync:async()=>new Uint8Array([1])};
    for (const node of [owner,slot,glyph]) nodes.set(node.id,node);
    glyphs.push(glyph);
  }
  f.api.getNodeByIdAsync=async id=>nodes.get(id);
  f.frame.findAllWithCriteria=()=>glyphs;
  const rows=await f.scan();
  assert.deepEqual(rows.map(row=>[row.rowId,row.newKey]),[['status-glyph0','new20'],['status-glyph1','new20']]);
  await f.replace(rows);
  assert.deepEqual(f.writes,[[0,{Type:'Icon 20'}],[0,{[modern]:'component-new20'}],[1,{[modern]:'component-new20'}]]);
  assert.deepEqual(f.result().completedIds,rows.map(row=>row.rowId));
  assert.deepEqual(await f.scan(),[]);
});

test('Desktop Tag and FilterTag match the two published addon branches for every view',async()=>{
  const {desktopIconSlot,desktopTarget}=require('../../src/skills/reglyph/desktop-icon-slots');
  const tagSets=[
    '0295ff0c7102243ec9b0a866ad21b4c6f4430fab','86344ce15ad7bf2c1bb9cb3dd90699b222955c05',
    'dfb823ac26ff2f4c94183c806718cf306538a6ca','3b4223a832cc19da2cf1359bcf012d0422386e3c',
    '803c13dfad85529236d9dfa5b39ad9e29094299b'
  ];
  const filterSets=[
    'd9b9681e2ae6538708cecc0c57ecdb5cac8f2691','bac591ead76fa7e77c20d4ff195418163ce92636',
    '197e6996c73364691be228636bb41d7bccbbed3b'
  ];
  const compact='24e2f4ddddc89ef024f8f1ef3f4bc51a0e5eac68', regular='f33ce04b0651b062f10be88deab065ba67bf7171';
  const icon16='Icon-16#39632:1', icon20='Icon-20#119275:0', icon24='Icon-24#13:0';
  const mainOf=async node=>node.main;
  function match(key,size,type,addonKey,property,options=['Icon-16','Icon-20'],slotSize=24) {
    const owner={id:'owner',type:'INSTANCE',componentProperties:{Size:{value:size}},
      main:{parent:{type:'COMPONENT_SET',key}}};
    const slot={id:'addon',type:'INSTANCE',parent:owner,width:slotSize,height:slotSize,
      main:{parent:{type:'COMPONENT_SET',key:addonKey,componentPropertyDefinitions:{Type:{variantOptions:options}}}},
      componentProperties:{Type:{value:type},[property]:{type:'INSTANCE_SWAP'}}};
    const paint={type:'BOOLEAN_OPERATION',parent:slot};
    return desktopIconSlot({type:'INSTANCE',parent:paint,componentPropertyReferences:{mainComponent:property}},mainOf);
  }
  const {icons}=desktopFixture([]);
  for (const [name,sets,largeSizes] of [['Tag',tagSets,['48','56']],['FilterTag',filterSets,['48']]]) {
    for (const key of sets) {
      for (const size of ['32','40']) {
        const rule=await match(key,size,'Icon-16',compact,icon16);
        assert.deepEqual([rule.component,rule.targetVariant,rule.targetProperty,rule.targetSize],
          [name,'Icon-20',icon20,20]);
        assert.equal(desktopTarget(icons[1],icons,rule),'new20');
      }
      for (const size of largeSizes) {
        const rule=await match(key,size,'Icon-24',regular,icon24);
        assert.deepEqual([rule.component,rule.targetVariant,rule.targetProperty,rule.targetSize],
          [name,'Icon-24',icon24,24]);
        assert.equal(desktopTarget(icons[0],icons,rule),'new24');
      }
    }
    for (const type of ['Arrow','Clear','Indicator','Spinner','SwapMe']) {
      assert.equal(await match(sets[0],'32',type,compact,icon16),null);
    }
  }
  assert.equal(await match('unlisted-tag','32','Icon-16',compact,icon16),null);
  assert.equal(await match(tagSets[0],'40','Icon-16',compact,icon16,['Icon-16']),null);
  assert.equal(await match(tagSets[0],'48','Icon-24',regular,icon24,[],20),null);
  assert.equal(await match(filterSets[0],'56','Icon-24',regular,icon24),null);
});

test('Desktop field addons preserve their icon role in normal and inverted variants',async()=>{
  const {desktopIconSlot,desktopTarget}=require('../../src/skills/reglyph/desktop-icon-slots');
  const normal={
    compact:'68d307caaf69aa2a45da323122de300c5e46753b', regular:'3f7776ef49fac652200db185237d50ec96ef6253',
    from:'Icon-16#29:463', to:'Icon-20#119365:0', large:'Instance#29:463'
  };
  const inverted={
    compact:'37e8c38f7b23fc112990c8680d13c71b59f70c6f', regular:'1a9f02292268e04f4551162957e06d2c1a0d379d',
    from:'icon-16#29:463', to:'icon-20#119291:0', large:'Icon-24#29:463'
  };
  const profiles=[
    ['Input','ef458e5f86b2e18e6f2ff21e21018f6c4ae85b0d',normal],
    ['Input','60636c863b9221d3fffbd6e75cfa279cc0924646',inverted],
    ['AmountInput','a90688f769a54a8975d82859e2079ae155fec102',normal],
    ['AmountInput','a8bb38c8f281585728559ae262e02992df0057bc',inverted],
    ['NumberInput','a7b204bd29a0617346a6e45af793c2fe7156f78b',normal],
    ['NumberInput','eef1a60dcd2746910a95f0af890655cd547e669a',inverted],
    ['SliderInput','29dd11dd8b2ab961ec693dcf925be095df31448a',normal],
    ['SliderInput','91cc6d8793caa5b885c09974cbadca1f057095d9',inverted],
    ['UniversalDateInput','c4dc7e56af9fb0cbb4f277ea45a7bfdb31aabb29',normal],
    ['UniversalDateInput','c3b4e3e37abf65f5e7e4eeb93937baccc76b8750',inverted],
    ['Select','42d1667ee48223266b727ff3f9bcd7e4608acbbc',normal],
    ['Select','f7a27c9c11fe989fc5628198a49e946eaae3ae20',inverted],
    ['SelectWithTags','5c25c330e7364ec32b6606fa40ddb3c74a397217',normal],
    ['SelectWithTags','ae183de616998bdd050288d8d4f02fd3d82769c1',inverted]
  ];
  const roles=['IconPrimary','IconSecondary','IconTertiary'];
  const compactTypes=roles.flatMap(role=>[role+'-16',role+'-20']);
  const mainOf=async node=>node.main;
  function match(key,size,type,addonKey,property,variantOptions=compactTypes,nestedOwnerKey) {
    const owner={id:'field',type:'INSTANCE',componentProperties:{Size:{value:size}},
      main:{parent:{type:'COMPONENT_SET',key}}};
    const width=size==='40'?16:24;
    const nearestOwner=nestedOwnerKey?{id:'nested',type:'INSTANCE',parent:owner,componentProperties:owner.componentProperties,
      main:{parent:{type:'COMPONENT_SET',key:nestedOwnerKey}}}:owner;
    const slot={id:'addon',type:'INSTANCE',parent:nearestOwner,width,height:width,
      main:{parent:{type:'COMPONENT_SET',key:addonKey,componentPropertyDefinitions:{Type:{variantOptions}}}},
      componentProperties:{Type:{value:type},[property]:{type:'INSTANCE_SWAP'}}};
    return desktopIconSlot({type:'INSTANCE',parent:slot,componentPropertyReferences:{mainComponent:property}},mainOf);
  }
  const {icons}=desktopFixture([]);
  for (const [name,key,theme] of profiles) {
    for (const role of roles) {
      const compact=await match(key,'40',role+'-16',theme.compact,theme.from);
      if (name==='SelectWithTags'||name==='SliderInput') {
        assert.equal(compact,null);
      } else {
        assert.deepEqual([compact.component,compact.sourceVariant,compact.targetVariant,compact.targetProperty,compact.targetSize],
          [name,role+'-16',role+'-20',theme.to,20]);
        assert.equal(desktopTarget(icons[1],icons,compact),'new20');
      }
      for (const size of ['48','56','64','72']) {
        const large=await match(key,size,role,theme.regular,theme.large);
        assert.deepEqual([large.component,large.targetVariant,large.targetProperty,large.targetSize],[name,role,theme.large,24]);
        assert.equal(desktopTarget(icons[0],icons,large),'new24');
      }
    }
    for (const type of ['SwapMe','Arrow_Down','ClearButton','Spinner','StatusPositive','StatusNegative','Info']) {
      assert.equal(await match(key,'48',type,theme.regular,theme.large),null);
    }
  }
  const input=profiles[0][1];
  assert.equal(await match(input,'40','IconPrimary-16',normal.compact,inverted.from),null);
  assert.equal(await match(input,'40','IconSecondary-16',normal.compact,normal.from,['IconPrimary-20']),null);
  assert.equal(await match(input,'48','IconPrimary-16',normal.compact,normal.from),null);
  assert.equal(await match('unlisted-field','48','IconPrimary',normal.regular,normal.large),null);
  const amount=profiles.find(([name])=>name==='AmountInput')[1];
  const number=profiles.find(([name])=>name==='NumberInput')[1];
  assert.equal(await match(amount,'48','IconPrimary',normal.regular,normal.large,compactTypes,
    'dbdfa8c78d662c74d29fca1cc254e90809ca6bab'),null);
  assert.equal(await match(number,'40','IconPrimary-16',normal.compact,normal.from,compactTypes,
    '7ec92c04fba1155071eaa5e2fcf11fddc119e434'),null);
});

test('Desktop swaps supported ActionButton, Link and OptionListCellContent icons on the owning instance',async()=>{
  const f=desktopFixture([]);
  const actionButton='dcb5dc1f3ad0e2150b6699f6ee5bbeefb0e9e023';
  const link='c1a788fea95f376b3c344b85ce006493b530db94';
  const action='Icon 24#603:1';
  const optionContent='3eda50371f35fd43c8def6c106bf95471a002d70';
  const optionIcon='Icon 24#204:146';
  const left24='Left icon 24#493:25', right24='Right icon 24#493:21';
  const left20='Left icon 20#145985:35', right20='Right icon 20#145985:40';
  const nodes=new Map(), glyphs=[];
  const cases=[
    [actionButton,'View','Primary',[[action,24]]],
    [actionButton,'View','Secondary',[[action,24]]],
    [actionButton,'View','Secondary',[[action,16]]],
    [link,'Size','L (18-24)',[[left24,24],[right24,24]]],
    [link,'Size','M (16-24)',[[left24,24],[right24,24]]],
    [link,'Size','S (14-20) (Size-20 icons)',[[left20,16],[right20,16]]],
    [link,'Size','S (14-20)',[['Left icon 16#493:13',16],[right20,16]]],
    [link,'Size','M (16-24)',[[left20,16],[right24,24,false]]],
    ['other-family','Size','L (18-24)',[[left24,24]]],
    [optionContent,'Icon','True',[[optionIcon,24],['Control#92169:4',24]]],
    [optionContent,'Icon','False',[[optionIcon,24]]],
    [optionContent,'Icon','True',[[optionIcon,16]]],
    ['0516997e8e6beed78da92b0573d56d8f1ea261e1','Icon','True',[[optionIcon,24]]]
  ];
  for (const [index,[key,variantProperty,variant,icons]] of cases.entries()) {
    const props={[variantProperty]:{type:'VARIANT',value:variant}}, children=[];
    const owner={id:'direct-owner'+index,type:'INSTANCE',parent:f.frame,x:0,y:0,width:144,height:32,
      componentProperties:props,getMainComponentAsync:async()=>({parent:{type:'COMPONENT_SET',key}}),
      findAllWithCriteria:()=>children,setProperties(patch){
        f.writes.push([index,patch]);
        for (const [property,value] of Object.entries(patch)) props[property].value=value;
      }};
    nodes.set(owner.id,owner);
    for (const [side,[property,nativeSize,visible=true]] of icons.entries()) {
      props[property]={type:'INSTANCE_SWAP',value:'component-old'};
      const parent={type:'FRAME',visible,parent:owner};
      const glyph={id:'direct-glyph'+index+'-'+side,type:'INSTANCE',name:'Glyph',parent,children:[],
        componentPropertyReferences:{mainComponent:property},
        getMainComponentAsync:async()=>({id:props[property].value,key:props[property].value.replace('component-',''),
          width:nativeSize,height:nativeSize}),
        exportAsync:async()=>new Uint8Array([1])};
      children.push(glyph);glyphs.push(glyph);nodes.set(glyph.id,glyph);
    }
  }
  const read=f.api.getNodeByIdAsync;
  f.api.getNodeByIdAsync=async id=>nodes.get(id) || read(id);
  f.frame.findAllWithCriteria=()=>glyphs;
  const rows=await f.scan();
  assert.deepEqual(rows.map(r=>[r.rowId,r.newKey]),[
    ['direct-glyph0-0','new24'],['direct-glyph1-0','new24'],
    ['direct-glyph3-0','new24'],['direct-glyph3-1','new24'],
    ['direct-glyph4-0','new24'],['direct-glyph4-1','new24'],
    ['direct-glyph5-0','new20'],['direct-glyph5-1','new20'],['direct-glyph9-0','new24']
  ]);
  await f.replace(rows);
  assert.equal(f.result().replaced,rows.length);
  assert.deepEqual(f.writes,[
    [0,{[action]:'component-new24'}],[1,{[action]:'component-new24'}],
    [3,{[left24]:'component-new24'}],[3,{[right24]:'component-new24'}],
    [4,{[left24]:'component-new24'}],[4,{[right24]:'component-new24'}],
    [5,{[left20]:'component-new20'}],[5,{[right20]:'component-new20'}],
    [9,{[optionIcon]:'component-new24'}]
  ]);
  assert.deepEqual(await f.scan(),[]);
});

test('Desktop WidgetPlate replaces only a visible legacy icon in its 20px IconPrimary addon',async()=>{
  const f=desktopFixture([]);
  const family='d006e827ed70f589b6ac8a7566705721d5f1ace5';
  const binding='Icon#145706:0';
  const nodes=new Map(), glyphs=[];
  const cases=[
    {preset:'IconPrimary'}, {preset:'IconPrimary',source:'new20'},
    {preset:'Chevron',bound:false}, {preset:'None'}, {preset:'SwapMe'},
    {preset:'IconPrimary',headerVisible:false}, {preset:'IconPrimary',size:24},
    {preset:'IconPrimary',key:'other-addon'}
  ];
  for (const [index,{preset,source='old',bound=true,headerVisible=true,size=20,key=family}] of cases.entries()) {
    const header={id:'widget-header'+index,type:'INSTANCE',parent:f.frame,visible:headerVisible,
      getMainComponentAsync:async()=>({key:'3fdb8e7c23f8ebafb5c4cabce422e903ff550504'})};
    const props={Presets:{type:'VARIANT',value:preset},[binding]:{type:'INSTANCE_SWAP',value:'component-'+source}};
    const addon={id:'widget-addon'+index,type:'INSTANCE',parent:header,x:5,y:0,width:size,height:size,
      componentProperties:props,getMainComponentAsync:async()=>({parent:{type:'COMPONENT_SET',key}}),
      findAllWithCriteria:()=>[glyph],setProperties(patch){
        f.writes.push([index,patch]);
        props[binding].value=patch[binding];
      }};
    const glyph={id:'widget-icon'+index,type:'INSTANCE',name:'Widget icon',parent:addon,children:[],
      componentPropertyReferences:bound?{mainComponent:binding}:{},
      getMainComponentAsync:async()=>({id:props[binding].value,key:props[binding].value.replace('component-','')}),
      exportAsync:async()=>new Uint8Array([1])};
    nodes.set(addon.id,addon);nodes.set(glyph.id,glyph);glyphs.push(glyph);
  }
  const read=f.api.getNodeByIdAsync;
  f.api.getNodeByIdAsync=async id=>nodes.get(id) || read(id);
  f.frame.findAllWithCriteria=()=>glyphs;
  const rows=await f.scan();
  assert.deepEqual(rows.map(r=>[r.rowId,r.newKey]),[['widget-icon0','new20']]);
  await f.replace(rows);
  assert.equal(f.result().replaced,1);
  assert.deepEqual(f.writes,[[0,{[binding]:'component-new20'}]]);
  const {width,height}=nodes.get('widget-addon0');
  assert.deepEqual([width,height],[20,20]);
  assert.deepEqual(await f.scan(),[]);
});

test('Desktop BenefitCard replaces the scaled glyph in both graphic presets in place',async()=>{
  const f=desktopFixture([]);
  const graphicFamily='b221a157df3d0f2a3ea77e5ddb2e0481825850c0';
  const iconViewFamily='f188fb1de981b2f32966f4844a4b10cffdb81c35';
  const contentFamily='913a526e98f177533ca3e4495d6658d0120e6afe';
  const binding='Icon 24#448:2';
  const nodes=new Map(), glyphs=[];
  const cases=[
    {family:graphicFamily,size:32}, {family:iconViewFamily,size:48},
    {family:'other-graphic',size:32}, {family:graphicFamily,size:24},
    {family:graphicFamily,size:32,visible:false}
  ];
  for (const [index,{family,size,visible=true}] of cases.entries()) {
    const owner={id:'benefit-graphic'+index,type:'INSTANCE',parent:f.frame,visible,
      x:0,y:0,width:size,height:size,getMainComponentAsync:async()=>({parent:{type:'COMPONENT_SET',key:family}})};
    const props={Size:{type:'VARIANT',value:'32'},Type:{type:'VARIANT',value:'Icon'},
      [binding]:{type:'INSTANCE_SWAP',value:'component-old'}};
    const slot={id:'benefit-content'+index,type:'INSTANCE',parent:owner,x:0,y:0,width:size,height:size,
      componentProperties:props,getMainComponentAsync:async()=>({parent:{type:'COMPONENT_SET',key:contentFamily}}),
      findAllWithCriteria:()=>[glyph],setProperties(patch){
        f.writes.push([index,patch]);
        props[binding].value=patch[binding];
      }};
    const glyph={id:'benefit-icon'+index,type:'INSTANCE',name:'Glyph',parent:slot,width:32,height:32,children:[],
      componentPropertyReferences:{mainComponent:binding},
      getMainComponentAsync:async()=>({id:props[binding].value,key:props[binding].value.replace('component-','')}),
      exportAsync:async()=>new Uint8Array([1])};
    nodes.set(owner.id,owner);nodes.set(slot.id,slot);nodes.set(glyph.id,glyph);glyphs.push(glyph);
  }
  const read=f.api.getNodeByIdAsync;
  f.api.getNodeByIdAsync=async id=>nodes.get(id) || read(id);
  f.frame.findAllWithCriteria=()=>glyphs;
  const rows=await f.scan();
  assert.deepEqual(rows.map(r=>[r.rowId,r.newKey,r.desktopContent.component]),[
    ['benefit-icon0','new24','BenefitCardGraphic'],['benefit-icon1','new24','IconView']
  ]);
  await f.replace(rows);
  assert.equal(f.result().replaced,2);
  assert.deepEqual(f.writes,[[0,{[binding]:'component-new24'}],[1,{[binding]:'component-new24'}]]);
  assert.deepEqual(glyphs.slice(0,2).map(({width,height})=>[width,height]),[[32,32],[32,32]]);
  assert.deepEqual(await f.scan(),[]);
});

test('Desktop TabsPrimary, PureCell, ProductCover and SegmentedControl replace icons in place',async()=>{
  const {desktopIconSlot,desktopTarget}=require('../../src/skills/reglyph/desktop-icon-slots');
  const {icons}=desktopFixture([]);
  const tab='8d45c768b56f9781ec44a60b93a5467a3310236c';
  const tabAddon='f875b10e3bb447d250a4208675e5dbaefa24b754';
  const pure='6f52eb09fb75c59e3624216d8f409af586e24d6c';
  const pureGraphics='d92089a4cc5583c5d6e8d45c5a935534235183d1';
  const pureAddon='714768011612625389e25ec27842bce3990aa25e';
  const cover='c0f885409312a8f9d209203eb036b841b36aa67d';
  const segment20='3ead549c3b36747378218591b7af045256f85c62';
  const segment24='35a54ab32bab49dd36441dc4caf750f5066fff9f';
  const family=key=>({type:'COMPONENT_SET',key});
  function match(ownerKey,slotKey,variantProperty,variant,binding,nativeSize,slotSize=nativeSize) {
    const owner={id:'owner',type:'INSTANCE',main:{parent:family(ownerKey)}};
    const slot=slotKey?{id:'slot',type:'INSTANCE',parent:owner,main:{parent:family(slotKey)}}:owner;
    slot.width=slot.height=slotSize;
    slot.componentProperties={[variantProperty]:{type:'VARIANT',value:variant},[binding]:{type:'INSTANCE_SWAP'}};
    const glyph={parent:slot,main:{width:nativeSize,height:nativeSize},componentPropertyReferences:{mainComponent:binding}};
    return desktopIconSlot(glyph,async n=>n.main);
  }
  const cases=[
    ['TabsPrimary',tab,tabAddon,'Type','Icon 16','Icon 16#145:0',16,16,20],
    ['TabsPrimary',tab,tabAddon,'Type','Icon 24','Icon 24#13:0',24,24,24],
    ['PureCell',pure,pureGraphics,'Type','Icon 16','Icon 16#3644:5',16,16,20],
    ['PureCell',pure,pureGraphics,'Type','Icon 24','Icon 24#3644:0',24,24,24],
    ['PureCell',pure,pureAddon,'Type','Icon 16','Icon S (16)#99:0',16,16,20],
    ['PureCell',pure,pureAddon,'Type','Icon 24','Icon M (24)#66:0',24,24,24],
    ['ProductCover.Single',cover,null,'Size','32x51','icon 16#10811:50',16,16,20],
    ['SegmentedControl','e58f3fa5a99ed48b8a2838764f9183848c3e74b6',segment20,'Type','Icon_20','Instance#150763:5',16,20,20],
    ['SegmentedControl','5025b086f5dbd0e5f00561e9b1a651a9251b611f',segment20,'Type','Icon_20','Instance#150763:5',16,20,20],
    ['SegmentedControl','3d5e316be177a76d995b2a478a0da65f89ccc27d',segment24,'Type','Icon_24','Instance#150763:8',24,24,24],
  ];
  for (const size of ['40x65','48x76','96x152','128x205','164x264']) {
    cases.push(['ProductCover.Single',cover,null,'Size',size,'icon 24#10811:58',24,24,24]);
  }
  for (const [name,owner,slot,axis,variant,binding,nativeSize,slotSize,target] of cases) {
    const rule=await match(owner,slot,axis,variant,binding,nativeSize,slotSize);
    assert.deepEqual([rule.component,rule.ownerId,rule.id,rule.sourceVariant,rule.targetVariant,rule.targetProperty,rule.targetSize],
      [name,'owner',slot?'slot':'owner',variant,variant,binding,target]);
    assert.equal(desktopTarget(icons[2],icons,rule),'new'+target);
  }
  assert.equal(await match(tab,tabAddon,'Type','SwapMe','Icon 16#145:0',16),null);
  assert.equal(await match(tab,tabAddon,'Type','Icon 16','Icon 24#13:0',16),null);
  assert.equal(await match(tab,tabAddon,'Type','Icon 24',undefined,24),null);
  assert.equal(await match(pure,pureGraphics,'Type','IconView','Icon 24#3644:0',24),null);
  assert.equal(await match(cover,null,'Size','16x24','icon 16#10811:50',16),null);
  assert.equal(await match(cover,null,'Size','164x264','icon 24#10811:58',16),null);
  assert.equal(await match('unlisted-owner',segment20,'Type','Icon_20','Instance#150763:5',16,20),null);
  assert.equal(await match('e58f3fa5a99ed48b8a2838764f9183848c3e74b6',segment20,'Type','SwapMe','Instance#150763:5',16,20),null);
});

test('Desktop PromoTableView swaps the legacy IconPrimary glyph only in its head and body cells',async()=>{
  const f=desktopFixture([]);
  const addonFamily='44716bea82208f54db41ff60d1bdd724ef9d1fc3';
  const firstHead='df48125603444463db0bdd02c729a41c40213a78';
  const firstBody='f240de13ed9cf85b81cca886fa8040b8ddee5af2';
  const body='e228a90e128f8051a5b8dbbcebc63e7131898696';
  const binding='Instance#29:463';
  const cases=[
    {component:firstHead}, {family:firstBody}, {family:body},
    {family:'other-cell'}, {component:'other-head'}, {family:body,type:'Info'},
    {family:body,type:'SwapMe'}, {family:body,size:24}, {family:body,visible:false}
  ];
  const nodes=new Map(), glyphs=[];
  for (const [index,{component,family,type='IconPrimary',size=16,visible=true}] of cases.entries()) {
    const cell={id:'promo-cell'+index,type:'INSTANCE',parent:f.frame,x:0,y:0,width:176,height:48,
      getMainComponentAsync:async()=>family?{parent:{type:'COMPONENT_SET',key:family}}:{key:component}};
    const props={Type:{type:'VARIANT',value:type},[binding]:{type:'INSTANCE_SWAP',value:'component-old'}};
    const addon={id:'promo-addon'+index,type:'INSTANCE',parent:cell,visible,x:36,y:2,width:20.00004,height:20,
      componentProperties:props,getMainComponentAsync:async()=>({parent:{type:'COMPONENT_SET',key:addonFamily}}),
      findAllWithCriteria:()=>[glyph],setProperties(patch){
        f.writes.push([index,patch]);
        props[binding].value=patch[binding];
      }};
    const glyph={id:'promo-glyph'+index,type:'INSTANCE',name:'Glyph',parent:addon,width:size,height:size,children:[],
      componentPropertyReferences:{mainComponent:binding},
      getMainComponentAsync:async()=>({id:props[binding].value,key:props[binding].value.replace('component-',''),width:size,height:size}),
      exportAsync:async()=>new Uint8Array([1])};
    nodes.set(cell.id,cell);nodes.set(addon.id,addon);nodes.set(glyph.id,glyph);glyphs.push(glyph);
  }
  const read=f.api.getNodeByIdAsync;
  f.api.getNodeByIdAsync=async id=>nodes.get(id) || read(id);
  f.frame.findAllWithCriteria=()=>glyphs;
  const rows=await f.scan();
  assert.deepEqual(rows.map(r=>[r.rowId,r.newKey,r.desktopContent.ownerId]),[
    ['promo-glyph0','new20','promo-cell0'],['promo-glyph1','new20','promo-cell1'],['promo-glyph2','new20','promo-cell2']
  ]);
  await f.replace(rows);
  assert.equal(f.result().replaced,3);
  assert.deepEqual(f.writes,[0,1,2].map(i=>[i,{[binding]:'component-new20'}]));
  assert.deepEqual(await f.scan(),[]);
});

test('Desktop table addons keep their role and use the modern property for the exact addon family',async()=>{
  const {desktopIconSlot,desktopTarget}=require('../../src/skills/reglyph/desktop-icon-slots');
  const {icons}=desktopFixture([]);
  const binding='Icon 16#145:0';
  const families=[
    ['TableBasic','dc50b7f934a12617650dea4d1e0364643c943597','Icon 20#146921:19'],
    ['TableBasic','ee7b2a7021d605b6ed845a59ac24483dc207ac80','Icon 20#146921:30'],
    ['TableBasic','165b473b485b8f826e976125c0dbd30554dfbc19','Icon 20#146921:41'],
    ['TableWide','45af1a909f44d5405c4a83bb460f50d26472ec95','Icon 20#146921:0'],
    ['TableWide','3b4883263eb7ee19e96958dd5f9ff51941d92378','Icon 20#146921:10']
  ];
  async function match(key,preset,iconSize=16,variantOptions=['IconPrimary','IconSecondary']) {
    const set={type:'COMPONENT_SET',key,componentPropertyDefinitions:{Presets:{variantOptions}}};
    const addon={id:'addon',type:'INSTANCE',main:{parent:set},
      componentProperties:{Presets:{value:preset},[binding]:{type:'INSTANCE_SWAP'}}};
    const glyph={parent:addon,main:{width:iconSize,height:iconSize},componentPropertyReferences:{mainComponent:binding}};
    return desktopIconSlot(glyph,async node=>node.main);
  }
  for (const [name,key,property] of families) {
    for (const role of ['IconPrimary','IconSecondary']) {
      const slot=await match(key,'❌ '+role);
      assert.deepEqual([slot.component,slot.id,slot.ownerId,slot.sourceVariant,slot.targetVariant,slot.targetProperty,slot.targetSize],
        [name,'addon','addon','❌ '+role,role,property,20]);
      assert.equal(desktopTarget(icons[0],icons,slot),'new20');
    }
    for (const preset of ['❌ IconTertiary','❌ IconCustom','IconPrimary','IconSecondary','SwapMe']) {
      assert.equal(await match(key,preset),null);
    }
  }
  const [,key]=families[0];
  assert.equal(await match(key,'❌ IconPrimary',24),null);
  assert.equal(await match(key,'❌ IconPrimary',16,['IconSecondary']),null);
  assert.equal(await match('unlisted-addon','❌ IconPrimary'),null);
});

test('channel change invalidates the plan even when both platforms use the same matrix',async()=>{
  const f=fixture();f.context();await f.request('scan');f.context('iOS','b2c');await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});
  assert.deepEqual(f.swaps,[]);assert.ok(f.messages.some(message=>message.event?.type==='error'));
});
test('changing iOS to Android while importing the target refuses the first swap',async()=>{
  const f=fixture();f.catalogs.default.newIcons.push({key:'manual',name:'Manual'});f.context();await f.request('scan');let release;
  f.setImports(()=>new Promise(resolve=>{release=resolve;}));
  const result=f.request('replace',{choices:[{oldKey:'old',newKey:'manual'}]});
  await new Promise(resolve=>setImmediate(resolve));assert.ok(release);f.context('Android');release({key:'manual'});await result;
  assert.deepEqual(f.swaps,[]);
});
test('unsupported target, changed source, hidden icon and wrong context revision never mutate',async()=>{
  for(const problem of ['target','source','hidden','revision']){
    const f=fixture();f.context();await f.request('scan');
    if(problem==='source')f.icon.getMainComponentAsync=async()=>({key:'another'});
    if(problem==='hidden')f.icon.visible=false;
    if(problem==='revision')f.bridge.accept({type:'reglyph-request',schemaVersion:p.SCHEMA,requestId:'reglyph-stale',revision:0,operation:'replace',payload:{choices:[{oldKey:'old',newKey:'new'}]}});
    else await f.request('replace',{choices:[{oldKey:'old',newKey:problem==='target'?'forged':'new'}]});
    assert.deepEqual(f.swaps,[]);
  }
});
test('service scenario is refused by native even when requested directly',async()=>{
  const f=fixture();f.context();await f.request('scenario',{id:'services'});
  assert.match(f.messages.findLast(m=>m.event?.type==='error').event.text,/Уважаемые экраны/);
  await f.request('scan',{scenarioId:'services'});
  assert.match(f.messages.findLast(m=>m.event?.type==='error').event.text,/Уважаемые экраны/);
  await f.request('replace',{choices:[{oldKey:'old',newKey:'logo'}]});assert.deepEqual(f.swaps,[]);
});
test('picker is one Line/Color=False/nearest24 representative per family; descriptions normalize without invented synonyms',()=>{
  const icons=[{key:'solid',familyId:'a',width:24,height:24,properties:{Style:'Solid',Color:'False'}},{key:'color',familyId:'a',width:24,height:24,properties:{Style:'Line',Color:'True'}},{key:'line',familyId:'a',width:24,height:24,properties:{Style:'Line',Color:'False'}},{key:'other',familyId:'b',properties:{Style:'Line'}}];
  assert.deepEqual(pickerRepresentatives(icons).map(icon=>icon.key),['line','other']);assert.equal(searchText('Альфа-Баллы, ёлка'),'альфа баллы елка');
});
test('client does not initialize the catalog or call an HTTP service on unsupported platforms',()=>{
  const sent=[];const client=createReglyphClient({send:message=>sent.push(message)});
  client.setContext({channelId:'b2b',pickerLabel:'MobileWeb'});client.open();client.start();
  assert.equal(sent.filter(message=>message.type==='reglyph-request').length,0);assert.equal(client.getState().supported,false);
  client.setContext({channelId:'b2b',pickerLabel:'Android'});
  assert.equal(sent.filter(message=>message.operation==='ready').length,1);assert.equal(client.getState().supported,true);
});
test('packaged catalogs keep the source service and native exceptions',()=>{
  const base=require('../../src/skills/reglyph/default.json'),services=require('../../src/skills/reglyph/services.json'),detection=require('../../src/skills/reglyph/detection.json');
  assert.equal(base.mappings.length,1499);assert.equal(services.mappings.length,382);
  assert.ok(base.nativeCurrencyKeys.length>0);assert.equal(services.legacyCurrencies,undefined);
  assert.ok(detection.protectedFixedIconRules.length);assert.ok(detection.protectedComponentSets.some(value=>value.name==='TabBarV2 ABM'));
  assert.ok(services.newIcons.every(icon=>icon.library==='Logo-corp'));
});

test('background preview yields to another Apollo operation before sending the next request',()=>{
  const sent=[];let otherBusy=false;const client=createReglyphClient({send:message=>sent.push(message),isBusy:()=>otherBusy});
  client.setContext({channelId:'b2b',pickerLabel:'iOS'});client.open();const ready=sent.at(-1);
  client.accept({type:'reglyph-event',schemaVersion:p.SCHEMA,revision:ready.revision,event:{type:'catalog',catalog:{scenarioId:'default',newIcons:[{key:'a'},{key:'b'}]}}});
  client.preview('a');client.preview('b');
  client.accept({type:'reglyph-result',schemaVersion:p.SCHEMA,revision:ready.revision,requestId:ready.requestId});
  const preview=sent.at(-1);assert.equal(preview.operation,'preview');assert.equal(client.busy(),false);
  otherBusy=true;client.accept({type:'reglyph-event',schemaVersion:p.SCHEMA,revision:ready.revision,event:{type:'preview',key:'a',image:'image'}});
  client.accept({type:'reglyph-result',schemaVersion:p.SCHEMA,revision:ready.revision,requestId:preview.requestId});
  assert.equal(sent.at(-1),preview);assert.equal(client.getState().available,false);
  otherBusy=false;client.refresh();assert.equal(sent.at(-1).operation,'preview');assert.equal(sent.at(-1).payload.key,'b');
});
function historyClient(withResult=true,onOperation=()=>null) {
  const sent=[],handled=new Set();const client=createReglyphClient({send:message=>sent.push(message),onOperation});
  const feed=event=>client.accept({type:'reglyph-event',schemaVersion:p.SCHEMA,revision:sent.find(message=>message.type==='reglyph-context').revision,event});
  function settle(){for(let i=0;i<sent.length;i++){const message=sent[i];if(message.type!=='reglyph-request'||handled.has(message.requestId))continue;handled.add(message.requestId);if(message.operation==='preview')feed({type:'preview',key:message.payload.key,image:'cached-'+message.payload.key});client.accept({type:'reglyph-result',schemaVersion:p.SCHEMA,revision:message.revision,requestId:message.requestId});}}
  client.setContext({channelId:'b2b',pickerLabel:'iOS'});client.open();
  feed({type:'catalog',catalog:{scenarioId:'default',newIcons:[{key:'new'},{key:'manual'}]}});settle();
  const rows=[{oldKey:'old',newKey:'new',ids:['icon'],name:'Old',image:'source-image'}];
  if(withResult){feed({type:'scan',scopeName:'Исходный фрейм',rows,observedRows:[{oldKey:'native',category:'native',ids:['native-icon']}]});client.choose('old','manual');settle();}
  return{client,sent,feed,settle,rows};
}
test('stale preview closes working results and invites a new check like ReGlyph',()=>{
  const f=historyClient();f.feed({type:'stale'});
  const state=f.client.getState();assert.equal(state.status,'error');assert.equal(state.planStale,true);assert.equal(state.errorCode,'SELECTION_CHANGED');
  assert.equal(state.confirmation,null);assert.equal(state.largePreview,null);
  const before=f.sent.length;f.client.replace();f.client.focus('icon');assert.equal(f.sent.length,before);
});
test('a new completed scan restores replacement after the previous result became historical',()=>{
  const f=historyClient();f.feed({type:'stale'});f.client.reset();f.settle();
  assert.equal(f.client.getState().planStale,false);assert.deepEqual(f.client.getState().rows,[]);
  f.client.start();f.feed({type:'scan',rows:f.rows});f.settle();f.client.replace();
  assert.equal(f.client.getState().status,'replacing');assert.equal(f.sent.at(-1).operation,'replace');
});
test('completed replacement summary and remaining rows survive scope invalidation',()=>{
  const f=historyClient();f.feed({type:'done',remainingRows:f.rows,replaced:1,skipped:1,failed:0});const result=f.client.getState().result;
  f.feed({type:'stale'});assert.equal(f.client.getState().status,'done');assert.equal(f.client.getState().result,result);
  f.client.back();assert.equal(f.client.getState().status,'preview');assert.equal(f.client.getState().planStale,true);
  const count=f.sent.length;f.client.replace();assert.equal(f.sent.length,count);
});
test('starting a scan clears old rows and an interrupted scan does not restore them',()=>{
  for(const hasResult of [true,false]){
    const f=historyClient(hasResult);f.client.start();assert.deepEqual(f.client.getState().rows,[]);assert.deepEqual(f.client.getState().observedRows,[]);
    f.feed({type:'stale'});f.feed({type:'error',requestType:'scan',text:'Selection changed'});
    assert.equal(f.client.getState().status,'error');assert.equal(f.client.getState().errorCode,'SELECTION_CHANGED');assert.deepEqual(f.client.getState().rows,[]);
  }
  const f=historyClient(false);f.client.start();f.feed({type:'error',requestType:'scan',text:'Read failed'});assert.equal(f.client.getState().error,'Read failed');
});
test('selection notifications cannot reset an interrupted pending scan to the idle invitation',()=>{
  const f=historyClient(false);f.client.start();f.feed({type:'stale'});
  f.feed({type:'selection',count:1});f.client.selection({valid:true});
  assert.equal(f.client.getState().status,'error');assert.equal(f.client.getState().errorCode,'SELECTION_CHANGED');assert.equal(f.client.busy(),true);
  f.feed({type:'error',requestType:'scan',text:'Selection changed'});f.settle();
  f.feed({type:'selection',count:1});f.client.selection({valid:true});
  assert.equal(f.client.getState().errorCode,'SELECTION_CHANGED');assert.equal(f.client.busy(),false);
  f.client.start();assert.equal(f.client.getState().status,'scanning');
});
test('only a no-selection error recovers on a valid selection, after the pending request has completed',()=>{
  const f=historyClient(false);f.client.start();f.feed({type:'error',requestType:'scan',code:'NO_SELECTION',text:'Select a frame'});
  f.feed({type:'selection',count:1});assert.equal(f.client.getState().status,'error');assert.equal(f.client.busy(),true);
  f.settle();assert.equal(f.client.getState().status,'idle');assert.equal(f.client.busy(),false);
  f.client.start();f.feed({type:'error',requestType:'scan',text:'Read failed'});f.settle();f.client.selection({valid:true});
  assert.equal(f.client.getState().status,'error');assert.equal(f.client.getState().error,'Read failed');
});
test('channel change still resets historical results and replacement failures remain explicit',()=>{
  const f=historyClient();f.feed({type:'stale'});f.client.setContext({channelId:'b2c',pickerLabel:'iOS'});
  assert.equal(f.client.getState().status,'idle');assert.deepEqual(f.client.getState().rows,[]);assert.equal(f.client.getState().planStale,false);
  const g=historyClient();g.client.replace();g.feed({type:'stale'});g.feed({type:'error',requestType:'replace',text:'Swap failed'});assert.equal(g.client.getState().error,'Swap failed');assert.equal(g.client.getState().status,'error');
});
test('changing selection prompts, refuses old actions, and Stay restores the original selection',async()=>{
  const f=fixture();f.context();await f.request('scan');
  const other={id:'other',type:'FRAME',parent:f.api.currentPage};f.api.currentPage.selection=[other];f.bridge.selectionChanged();
  const prompt=f.messages.findLast(m=>m.event?.type==='selection-confirmation').event;
  await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});assert.deepEqual(f.swaps,[]);
  await f.request('go-to',{id:'icon'});assert.deepEqual(f.api.currentPage.selection,[other]);
  await f.request('selection-decision',{token:prompt.token,decision:'stay'});assert.deepEqual(f.api.currentPage.selection,[f.frame]);
  await f.request('go-to',{id:'icon'});f.bridge.selectionChanged();assert.deepEqual(f.api.currentPage.selection,[f.icon]);
  assert.equal(f.messages.findLast(m=>m.event?.type==='selection-confirmation').event,prompt,'inspecting an icon does not prompt again');
  await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});assert.deepEqual(f.swaps,['new']);
});
test('Switch discards the old selection plan and immediately scans the newly selected frame',async()=>{
  const f=fixture();f.context();await f.request('scan');
  const otherIcon=Object.assign({},f.icon,{id:'other-icon'}),other={id:'other',name:'Новый фрейм',type:'FRAME',parent:f.api.currentPage,findAllWithCriteria:()=>[otherIcon]};otherIcon.parent=other;
  f.api.currentPage.selection=[other];f.bridge.selectionChanged();const token=f.messages.findLast(m=>m.event?.type==='selection-confirmation').event.token;
  await f.request('selection-decision',{token,decision:'switch'});
  const scan=f.messages.findLast(m=>m.event?.type==='scan').event;assert.equal(scan.scopeName,'Новый фрейм');assert.deepEqual(scan.rows[0].ids,['other-icon']);
  assert.ok(f.messages.some(m=>m.event?.type==='selection-switch-started'));assert.deepEqual(f.swaps,[]);
});
test('a changed selection while reading cancels the scan rather than pinning the old frame',async()=>{
  const f=fixture();f.context();const other={id:'other',type:'FRAME',parent:f.api.currentPage};let changed=false;
  f.icon.getMainComponentAsync=async()=>{if(!changed){changed=true;f.api.currentPage.selection=[other];f.bridge.selectionChanged();}return{key:'old'};};
  await f.request('scan');assert.equal(f.messages.some(m=>m.event?.type==='scan'),false);
  await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});assert.deepEqual(f.swaps,[]);
});
test('an unchanged selection notification while reading does not cancel the scan',async()=>{
  const f=fixture();f.context();let notified=false;
  f.icon.getMainComponentAsync=async()=>{if(!notified){notified=true;f.bridge.selectionChanged();}return{key:'old'};};
  const start=f.messages.length;await f.request('scan');
  assert.ok(f.messages.slice(start).some(m=>m.event?.type==='scan'));assert.equal(f.messages.slice(start).some(m=>m.event?.type==='stale'),false);
});
test('an invalidated scan stops in the header prepass without reading the remaining components',async()=>{
  const f=fixture();f.context();let reads=0;
  f.icon.getMainComponentAsync=async()=>{f.api.currentPage.selection=[{id:'other'}];f.bridge.selectionChanged();return{key:'old'};};
  const extra=Object.assign({},f.icon,{id:'extra',getMainComponentAsync:async()=>{reads++;return{key:'old'};}});
  f.frame.findAllWithCriteria=()=>[f.icon,extra];await f.request('scan');
  assert.equal(reads,0);assert.equal(f.bridge.busy(),false);assert.equal(f.messages.some(m=>m.event?.type==='scan'),false);assert.deepEqual(f.swaps,[]);
});
test('switching pages prompts and Stay returns to the original page and full selection',async()=>{
  const f=fixture();f.context();await f.request('scan');const original=f.api.currentPage;
  f.api.currentPage={id:'other-page',type:'PAGE',selection:[],findAllWithCriteria:()=>[]};f.bridge.selectionChanged();
  const prompt=f.messages.findLast(m=>m.event?.type==='selection-confirmation').event;
  await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});assert.deepEqual(f.swaps,[]);
  await f.request('selection-decision',{token:prompt.token,decision:'stay'});assert.equal(f.api.currentPage,original);assert.deepEqual(original.selection,[f.frame]);
  await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});assert.deepEqual(f.swaps,['new']);
});
test('superseded selection decisions cannot restore a previous selection',async()=>{
  const f=fixture();f.context();await f.request('scan');const first={id:'first'},second={id:'second'};
  f.api.currentPage.selection=[first];f.bridge.selectionChanged();const token=f.messages.findLast(m=>m.event?.type==='selection-confirmation').event.token;
  f.api.currentPage.selection=[second];f.bridge.selectionChanged();await f.request('selection-decision',{token,decision:'stay'});
  assert.deepEqual(f.api.currentPage.selection,[second]);assert.deepEqual(f.swaps,[]);
});
test('a newer canvas selection supersedes an asynchronous Stay lookup',async()=>{
  const f=fixture();f.context();await f.request('scan');
  f.api.currentPage.selection=[{id:'first'}];f.bridge.selectionChanged();const token=f.messages.findLast(m=>m.event?.type==='selection-confirmation').event.token;
  const getNode=f.api.getNodeByIdAsync;let release;
  f.api.getNodeByIdAsync=async id=>{if(id==='frame')await new Promise(resolve=>{release=resolve;});return getNode(id);};
  const decision=f.request('selection-decision',{token,decision:'stay'});await new Promise(resolve=>setImmediate(resolve));
  const latest={id:'latest'};f.api.currentPage.selection=[latest];f.bridge.selectionChanged();release();await decision;
  assert.deepEqual(f.api.currentPage.selection,[latest]);assert.deepEqual(f.swaps,[]);
});
async function delayedPageReturn(f,change){
  f.context();await f.request('scan');const original=f.api.currentPage;
  f.api.currentPage={id:'away',type:'PAGE',selection:[],findAllWithCriteria:()=>[]};f.bridge.selectionChanged();
  const token=f.messages.findLast(m=>m.event?.type==='selection-confirmation').event.token;
  let release;
  f.api.setCurrentPageAsync=async page=>{f.api.currentPage=page;f.bridge.selectionChanged();await new Promise(resolve=>{release=resolve;});};
  const result=f.request('selection-decision',{token,decision:'stay'});await new Promise(resolve=>setImmediate(resolve));
  change(original);release();await result;return{original,token};
}
test('Stay preserves a newer frame chosen during page return and prompts again with a fresh token',async()=>{
  const f=fixture();let latest;
  const {original,token}=await delayedPageReturn(f,page=>{latest={id:'latest',type:'FRAME',parent:page};page.selection=[latest];f.bridge.selectionChanged();});
  assert.equal(f.api.currentPage,original);assert.deepEqual(original.selection,[latest]);assert.deepEqual(f.swaps,[]);
  const repeat=f.messages.findLast(m=>m.event?.type==='selection-confirmation').event;
  assert.notEqual(repeat.token,token);assert.equal(repeat.reason,'changed-during-restore');
  f.bridge.selectionChanged();assert.equal(f.messages.findLast(m=>m.event?.type==='selection-confirmation').event.reason,'changed-during-restore');
  await f.request('selection-decision',{token,decision:'stay'});assert.deepEqual(original.selection,[latest],'the old decision cannot overwrite the new selection');
  await f.request('selection-decision',{token:repeat.token,decision:'stay'});assert.deepEqual(original.selection,[f.frame]);
});
test('the repeated prompt can check the newer frame without replacing it automatically',async()=>{
  const f=fixture();let latest;
  await delayedPageReturn(f,page=>{const icon=Object.assign({},f.icon,{id:'latest-icon'});latest={id:'latest',type:'FRAME',name:'Latest',parent:page,findAllWithCriteria:()=>[icon]};icon.parent=latest;page.selection=[latest];f.bridge.selectionChanged();});
  const repeat=f.messages.findLast(m=>m.event?.type==='selection-confirmation').event;
  await f.request('selection-decision',{token:repeat.token,decision:'switch'});
  assert.deepEqual(f.api.currentPage.selection,[latest]);assert.deepEqual(f.messages.findLast(m=>m.event?.type==='scan').event.rows[0].ids,['latest-icon']);assert.deepEqual(f.swaps,[]);
});
test('Stay rechecks selection after page return even when the selection event has not arrived',async()=>{
  const f=fixture();let latest;
  await delayedPageReturn(f,page=>{latest={id:'latest',type:'FRAME',parent:page};page.selection=[latest];});
  assert.deepEqual(f.api.currentPage.selection,[latest]);assert.equal(f.messages.findLast(m=>m.event?.type==='selection-confirmation').event.reason,'changed-during-restore');
});
test('Stay preserves navigation to another page during return and prompts for its current selection',async()=>{
  const f=fixture();const newer={id:'newer-page',type:'PAGE',selection:[{id:'newer-frame'}]};
  await delayedPageReturn(f,()=>{f.api.currentPage=newer;f.bridge.selectionChanged();});
  assert.equal(f.api.currentPage,newer);assert.equal(newer.selection[0].id,'newer-frame');assert.equal(f.messages.findLast(m=>m.event?.type==='selection-confirmation').event.reason,'changed-during-restore');
});
test('the page-change notification from an ordinary Stay does not cause another prompt',async()=>{
  const f=fixture();const {original}=await delayedPageReturn(f,()=>{});
  assert.equal(f.api.currentPage,original);assert.deepEqual(original.selection,[f.frame]);assert.equal(f.messages.filter(m=>m.event?.type==='selection-confirmation').length,1);
  assert.equal(f.messages.findLast(m=>m.event?.type==='selection-confirmation-dismissed').event.type,'selection-confirmation-dismissed');
});
test('removed roots, moved sources and changed source components never use a saved plan',async()=>{
  for(const problem of ['removed-root','moved-root','moved-icon','removed-icon','source']){
    const f=fixture();f.context();await f.request('scan');const otherPage={id:'other-page',type:'PAGE'};
    if(problem==='removed-root')f.frame.removed=true;
    if(problem==='moved-root')f.frame.parent=otherPage;
    if(problem==='moved-icon')f.icon.parent=f.api.currentPage;
    if(problem==='removed-icon')f.icon.removed=true;
    if(problem==='source')f.icon.getMainComponentAsync=async()=>({key:'changed'});
    const start=f.messages.length;await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});assert.ok(f.messages.slice(start).some(m=>m.event?.type==='error'),problem);assert.deepEqual(f.swaps,[],problem);
  }
});
test('original scope is checked again after target import and immediately before swapping',async()=>{
  for(const during of ['import','prewrite']){
    const f=fixture();f.catalogs.default.newIcons.push({key:'manual',name:'Manual'});f.context();await f.request('scan');
    if(during==='import')f.setImports(async key=>{f.icon.parent=f.api.currentPage;return{key};});
    else {let reads=0;f.icon.getMainComponentAsync=async()=>{if(++reads===2)f.icon.parent=f.api.currentPage;return{key:'old'};};}
    await f.request('replace',{choices:[{oldKey:'old',newKey:during==='import'?'manual':'new'}]});assert.deepEqual(f.swaps,[],during);
  }
});
test('ordinary selection updates keep client choices, scope label and apply enabled',()=>{
  const f=historyClient(),before=f.client.getState();f.client.selection({valid:false});f.feed({type:'selection',count:1});
  assert.equal(f.client.getState().planStale,false);assert.equal(f.client.getState().rows,before.rows);assert.equal(f.client.getState().scopeName,'Исходный фрейм');f.client.replace();assert.equal(f.sent.at(-1).operation,'replace');
});

test('a late navigation error cannot replace the changed-selection invitation',()=>{
  const f=historyClient();f.client.focus('icon');const request=f.sent.at(-1);
  f.feed({type:'stale'});f.feed({type:'error',requestType:'go-to',text:'Selection changed'});
  f.client.accept({type:'reglyph-result',schemaVersion:p.SCHEMA,revision:request.revision,requestId:request.requestId,error:'Selection changed'});
  assert.equal(f.client.getState().status,'error');assert.equal(f.client.getState().errorCode,'SELECTION_CHANGED');assert.equal(f.client.getState().error,'');
});
test('selection confirmation decisions are serialized and dismiss when native restores selection',()=>{
  const f=historyClient();f.feed({type:'selection-confirmation',token:'one'});const before=f.sent.length;
  f.client.replace();f.client.focus('icon');assert.equal(f.sent.length,before);
  f.client.decideSelection('stay');assert.deepEqual(f.sent.at(-1).payload,{token:'one',decision:'stay'});
  f.feed({type:'selection-confirmation-dismissed'});f.settle();assert.equal(f.client.getState().selectionConfirmation,null);
  f.feed({type:'selection-confirmation',token:'two'});f.client.decideSelection('switch');f.feed({type:'selection-switch-started'});
  assert.equal(f.client.getState().status,'scanning');assert.deepEqual(f.client.getState().rows,[]);
});
test('successful large preview repairs a failed thumbnail and ignores superseded preview responses',()=>{
  const f=historyClient();f.feed({type:'preview-error',key:'new',text:'temporarily unavailable'});
  f.client.largePreview({key:'new'},'large');f.feed({type:'icon-preview',token:'large',image:'large-png',monochrome:true});
  assert.deepEqual(f.client.getState().images.get('new'),{image:'large-png',monochrome:true});assert.equal(f.client.getState().previewErrors.has('new'),false);
  f.client.largePreview({key:'manual'},'later');f.feed({type:'icon-preview',token:'large',image:'stale'});
  assert.equal(f.client.getState().images.get('new').image,'large-png');assert.equal(f.client.getState().largePreview.token,'later');
  f.client.closePreview();f.feed({type:'icon-preview',token:'later',image:'closed'});
  assert.equal(f.client.getState().largePreview,null);assert.notEqual(f.client.getState().images.get('manual')?.image,'closed');
});

test('a confirmed switch is journalled as a scan without counting Stay or adding icon counters',()=>{
  const events=[],f=historyClient(true,kind=>({finish:status=>events.push([kind,status])}));
  f.feed({type:'selection-confirmation',token:'stay'});f.client.decideSelection('stay');f.settle();assert.deepEqual(events,[]);
  f.feed({type:'selection-confirmation',token:'switch'});f.client.decideSelection('switch');f.feed({type:'selection-switch-started'});f.feed({type:'scan',rows:f.rows});f.settle();
  assert.deepEqual(events,[['reglyph-scan','completed']]);
});

test('ReGlyph statistics records scan and actual replacement; focus/previews do not add operations',()=>{
 const events=[],f=historyClient(false,kind=>({finish:status=>events.push([kind,status])}));
 f.client.start();f.feed({type:'scan',rows:f.rows,scopeName:'Original'});f.settle();
 assert.deepEqual(events,[['reglyph-scan','completed']]);
 f.client.focus('icon');f.settle();f.client.largePreview({id:'icon'},'preview');f.settle();assert.equal(events.length,1);
 f.client.replace();f.feed({type:'done',remainingRows:f.rows,replaced:0,skipped:0,failed:1,errors:['source changed']});f.settle();
 assert.deepEqual(events,[['reglyph-scan','completed'],['reglyph-replace','failed']]);
});

test('all AlertView sets and standalone components are observed as protected and cannot be replaced',async()=>{
  const detection=require('../../src/skills/reglyph/detection.json');
  const expected=['AlertNoInternet','AlertNotFound','AlertServerError','AlertNoAccessRights','AlertDefaultAction','AlertFilters','AlertDefault','AlertSearch','AlertLeaveSavePossible','AlertLeaveSaveImossible','AlertDelete'];
  const sets=detection.protectedComponentSets.filter(row=>row.scope==='alert-view'),components=detection.protectedComponents.filter(row=>row.scope==='alert-view');
  assert.equal(sets.length,21);assert.equal(components.length,12);
  const v2=[...sets,...components].filter(row=>row.name.startsWith('AlertViewV2 '));
  assert.deepEqual(v2.map(row=>row.key).sort(),[
    'c4c93254de1f2c69583d6de531e0b89cca5d1b3b','3d5d62fd07efff69afd51af4f5df433a4075e10c',
    'ef9d828b48410e5593b701c7c67902d955c4cc93','54c7bea4be49b5416e537432688b92976c068667',
    'b97bcc45c296b106468482f2b60e2aedeec0b45c','04916b147d7f5b67899ce14319f3b7529645f193',
    '977bb58fc6fb6606de806cfa885aca5b352d44e4','eab01794346fac404a597629eebc25913843f166',
    '22d6fb82d30c974d17d81574ab97f68d67ed6d20','03d646424ee6030f64b91b6dc97ee0037602c921',
    '5a3efb110e814b490b222e50b2fd8a91fbdae0b9',
  ].sort());
  for(const name of expected)assert.equal([...sets,...components].filter(row=>row.name==='AlertView (🟦) / '+name).length,2,name);
  for(const row of [...sets,...components])for(const view of sets.includes(row)?['Compact','Fullscreen']:['standalone']){
    const f=fixture(detection);f.context();
    f.frame.type='INSTANCE';f.frame.getMainComponentAsync=async()=>sets.includes(row)?{key:'owner-'+view,variantProperties:{ViewType:view},parent:{type:'COMPONENT_SET',key:row.key}}:{key:row.key};
    await f.request('scan');const scan=f.messages.findLast(m=>m.event?.type==='scan').event;
    assert.equal(scan.rows.length,0,row.name);assert.equal(scan.observedRows.length,1,row.name);assert.equal(scan.observedRows[0].category,'protected');
    await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});assert.deepEqual(f.swaps,[],row.name);
  }
});
test('an icon moved into an AlertView after scanning refuses replacement',async()=>{
  const detection=require('../../src/skills/reglyph/detection.json'),f=fixture(detection);f.context();await f.request('scan');
  f.frame.type='INSTANCE';f.frame.getMainComponentAsync=async()=>({key:detection.protectedComponents.find(row=>row.scope==='alert-view').key});
  await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});assert.deepEqual(f.swaps,[]);
});
test('verified Services header stops scanning and requires the pattern screen; an arbitrary text does not',async()=>{
  for(const verified of [true,false]){
    const f=fixture({containers:[],iconViewSets:[],serviceHeaderSets:[{key:'header-set'}]});f.context();
    const text={type:'TEXT',name:'_title',characters:'Сервисы',parent:null};
    const header={id:'header',type:'INSTANCE',parent:f.frame,getMainComponentAsync:async()=>({key:'header',parent:{type:'COMPONENT_SET',key:verified?'header-set':'unrelated'}}),findAllWithCriteria:()=>[text]};text.parent=header;
    f.frame.findAllWithCriteria=()=>[f.icon,header];await f.request('scan');
    assert.equal(f.messages.some(m=>m.event?.type==='services-pattern-required'),verified);
    assert.equal(f.messages.some(m=>m.event?.type==='scan'),!verified);assert.deepEqual(f.swaps,[]);
    if(verified){await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});assert.deepEqual(f.swaps,[]);}
  }
});
test('replacement has its own undo boundaries and Undo invalidates its plan and audit consumers',async()=>{
  const f=fixture();f.context();await f.request('scan');await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});
  assert.deepEqual(f.undoEvents,['commit','swap','commit']);assert.equal(f.changed(),1);
  await f.request('undo');assert.deepEqual(f.undoEvents,['commit','swap','commit','undo']);assert.equal(f.changed(),2);
  assert.ok(f.messages.some(m=>m.event?.type==='undo-complete'));
  await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});assert.deepEqual(f.swaps,['new']);
  await f.request('scan');assert.equal(f.messages.findLast(m=>m.event?.type==='scan').event.rows.length,1);
});
test('a failed swap still closes its undo batch',async()=>{
  const f=fixture();f.context();await f.request('scan');f.icon.swapComponent=()=>{f.undoEvents.push('attempt');throw Error('swap failed');};
  await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});assert.deepEqual(f.undoEvents,['commit','attempt','commit']);
  assert.equal(f.messages.findLast(m=>m.event?.type==='done').event.failed,1);
  assert.deepEqual(f.messages.findLast(m=>m.event?.type==='done').event.completedIds,[]);
});
test('Undo resets client choices, scope, summaries and dialogs and service requests stay disabled',()=>{
  const f=historyClient();const before=f.sent.length;f.client.scenario('services');assert.equal(f.sent.length,before);
  f.client.undo();assert.equal(f.sent.at(-1).operation,'undo');f.feed({type:'stale'});f.feed({type:'undo-complete'});f.settle();
  const state=f.client.getState();assert.equal(state.status,'idle');assert.equal(state.planStale,false);assert.deepEqual(state.rows,[]);assert.deepEqual(state.observedRows,[]);assert.equal(state.scopeName,'');assert.equal(state.result,null);assert.equal(state.confirmation,null);
  f.feed({type:'services-pattern-required'});assert.equal(f.client.getState().confirmation.type,'services-pattern-required');assert.equal(f.client.getState().status,'idle');
  f.client.dismissConfirmation();assert.equal(f.client.getState().confirmation,null);
});

test('an unexpected error after a successful swap still closes the partial batch',async()=>{
  const f=fixture();f.context();
  const second=Object.assign({},f.icon,{id:'second',name:'Second',swapComponent(){throw Error('should not run');}});
  const getNode=f.api.getNodeByIdAsync;f.api.getNodeByIdAsync=async id=>id==='second'?second:getNode(id);
  f.frame.findAllWithCriteria=()=>[f.icon,second];await f.request('scan');
  Object.defineProperty(second,'name',{get(){throw Error('node unavailable');}});
  await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});
  assert.deepEqual(f.undoEvents,['commit','swap','commit']);assert.equal(f.changed(),1);
  assert.match(f.messages.findLast(m=>m.event?.type==='error').event.text,/node unavailable/);
});
test('Undo respects platform and request revision guards and cannot run beside a scan',async()=>{
  for(const [platform,channel] of [['Desktop','b2c'],['MobileWeb','b2b']]){
    const f=fixture();f.context(platform,channel);await f.request('undo');assert.deepEqual(f.undoEvents,[]);
  }
  const f=fixture();f.context();f.bridge.accept({type:'reglyph-request',schemaVersion:p.SCHEMA,requestId:'reglyph-stale-undo',revision:0,operation:'undo',payload:{}});assert.deepEqual(f.undoEvents,[]);
  const h=historyClient(false);h.client.start();const before=h.sent.length;h.client.undo();assert.equal(h.sent.length,before);
});

test('standalone icon checking does not depend on a Proxy compatibility callback',async()=>{
  const sent=[];let checks=0;
  const client=createReglyphClient({send:message=>sent.push(message),beforeOperation:async()=>{checks++;throw Error('Proxy offline');}});
  client.setContext({channelId:'b2b',pickerLabel:'iOS'});
  await client.start();assert.equal(checks,0);assert.equal(sent.at(-1).operation,'scan');assert.equal(client.getState().error,'');
});

test('retry applies only a failed remaining plan and retains stale/busy protections',()=>{
  for(const failure of ['partial','error']){
    const f=historyClient();
    if(failure==='partial')f.feed({type:'done',remainingRows:f.rows,replaced:0,skipped:0,failed:1,errors:['swap failed']});
    else f.feed({type:'error',requestType:'replace',text:'swap failed'});
    f.client.retryReplace();assert.equal(f.sent.at(-1).operation,'replace');assert.equal(f.client.getState().status,'replacing');
    const count=f.sent.length;f.client.retryReplace();assert.equal(f.sent.length,count,'no parallel retry');
  }
  const stale=historyClient();stale.feed({type:'done',remainingRows:stale.rows,replaced:0,skipped:0,failed:1});stale.feed({type:'stale'});const count=stale.sent.length;stale.client.retryReplace();assert.equal(stale.sent.length,count);
  const success=historyClient();success.feed({type:'done',remainingRows:[],replaced:1,skipped:0,failed:0});const sent=success.sent.length;success.client.retryReplace();assert.equal(success.sent.length,sent);
});

test('incoming catalog writes and payload type spoofing cannot replace a saved mobile catalog',async()=>{
  const f=fixture();f.context('iOS');
  const key='apollo-reglyph-abm-v1-catalog',saved=JSON.parse(JSON.stringify(f.catalogs.default));
  await f.api.clientStorage.setAsync(key,saved);
  const forged=Object.assign({},saved,{mappings:[]});
  const denied=await f.request('catalog',{catalog:forged});
  assert.match(denied.error,/несовместимы/);
  assert.equal(f.messages.some(m=>m.event?.type==='catalog'),false);
  await f.request('ready',{type:'catalog',catalog:forged});
  assert.deepEqual(await f.api.clientStorage.getAsync(key),saved);
  assert.equal(f.messages.findLast(m=>m.event?.type==='catalog').event.catalog.mappings[0].newKey,'new');
  assert.deepEqual(f.swaps,[]);
});

test('catalog reload refreshes native membership/mapping and picker search without stale cached results',async()=>{
  const f=fixture();f.catalogs.default.newIcons.push({key:'manual',name:'Manual'});f.context();
  await f.request('scan');assert.equal(f.messages.findLast(m=>m.event?.type==='scan').event.rows[0].newKey,'new');
  const saved=JSON.parse(JSON.stringify(f.catalogs.default));saved.mappings=[{oldKey:'old',newKey:'manual'}];
  await f.api.clientStorage.setAsync('apollo-reglyph-abm-v1-catalog',saved);await f.request('ready');await f.request('scan');
  assert.equal(f.messages.findLast(m=>m.event?.type==='scan').event.rows[0].newKey,'manual');
  await f.request('replace',{choices:[{oldKey:'old',newKey:'manual'}]});assert.deepEqual(f.swaps,['manual']);
  const h=historyClient(false);h.feed({type:'catalog',catalog:{scenarioId:'default',newIcons:[{key:'new',name:'New'}]}});
  assert.equal(h.client.options({oldKey:'old'},'new')[0].items[0].key,'new');
  h.feed({type:'catalog',catalog:{scenarioId:'default',newIcons:[{key:'replacement',name:'Replacement'}]}});
  assert.deepEqual(h.client.options({oldKey:'old'},'new')[0].items,[]);
  assert.equal(h.client.options({oldKey:'old'},'replacement')[0].items[0].key,'replacement');h.settle();
});
test('multiple unknown occurrences with the same source key still require unambiguous row IDs',async()=>{
  const f=fixture({containers:[],iconViewSets:[{key:'view-set',directIconProperties:['Icon']}]});f.context();
  f.frame.type='INSTANCE';f.frame.getMainComponentAsync=async()=>({key:'view',parent:{type:'COMPONENT_SET',key:'view-set'}});
  f.icon.getMainComponentAsync=async()=>({key:'unknown'});f.icon.componentPropertyReferences={mainComponent:'Icon'};
  f.icon.children=[{type:'VECTOR',width:24,height:24,children:[],fills:[],strokes:[]}];
  const second=Object.assign({},f.icon,{id:'second',swapComponent(){assert.fail('Skipped occurrence changed');}});
  const getNode=f.api.getNodeByIdAsync;f.api.getNodeByIdAsync=async id=>id==='second'?second:getNode(id);
  f.frame.findAllWithCriteria=()=>[f.icon,second];await f.request('scan');
  const rows=f.messages.findLast(m=>m.event?.type==='scan').event.rows;assert.equal(rows.length,2);
  await f.request('replace',{choices:[{oldKey:'unknown',newKey:'new'}]});assert.deepEqual(f.swaps,[]);
  await f.request('replace',{choices:rows.map((row,i)=>({rowId:row.rowId,oldKey:row.oldKey,newKey:i?'':'new'}))});assert.deepEqual(f.swaps,['new']);
});

test('background acknowledgements drain the queue without redrawing unchanged UI state',()=>{
  const f=historyClient(false);let renders=0;const unsubscribe=f.client.subscribe(()=>renders++);
  f.client.preview('uncached');const request=f.sent.at(-1);assert.equal(request.operation,'preview');
  f.feed({type:'preview',key:'uncached',image:'preview'});const before=renders;
  f.client.accept({type:'reglyph-result',schemaVersion:p.SCHEMA,revision:request.revision,requestId:request.requestId});
  assert.equal(renders,before);assert.equal(f.client.getState().images.get('uncached').image,'preview');
  f.settle();assert.equal(f.client.busy(),false);
  f.client.preview('another');const preview=f.sent.at(-1);f.client.focus('icon');const queued=renders;
  f.client.accept({type:'reglyph-result',schemaVersion:p.SCHEMA,revision:preview.revision,requestId:preview.requestId});
  assert.ok(renders>queued,'queued foreground work still notifies the UI');assert.equal(f.sent.at(-1).operation,'go-to');assert.equal(f.client.busy(),true);
  f.settle();assert.equal(f.client.busy(),false);unsubscribe();
});

test('opening the catalog does not request PNGs; a completed scan publishes prepared targets atomically',()=>{
  const f=historyClient(false);assert.equal(f.sent.some(m=>m.operation==='preview'),false);
  let ready=false;const unsubscribe=f.client.subscribe(()=>{const state=f.client.getState();if(state.status==='preview'){assert.equal(state.images.get('new').image,'prepared');ready=true;}});
  f.feed({type:'scan',rows:f.rows,targetPreviews:[{key:'new',image:'prepared',monochrome:true}],previewErrors:[{key:'manual',text:'unavailable'}]});
  assert.equal(ready,true);assert.equal(f.client.getState().previewErrors.get('manual'),'unavailable');assert.equal(f.sent.some(m=>m.operation==='preview'),false);unsubscribe();
});
test('scan prepares only distinct suggested targets and reuses their cache on a second scan',async()=>{
  const f=fixture(),imported=[];let exports=0;
  f.catalogs.default.newIcons.push({key:'unused',name:'Unused'});
  f.setImports(async key=>{imported.push(key);return{key,width:24,height:24,children:[],exportAsync:async()=>{exports++;return new Uint8Array([1]);}};});
  const second=Object.assign({},f.icon,{id:'second'});f.frame.findAllWithCriteria=()=>[f.icon,second];f.context();await f.request('ready');assert.deepEqual(imported,[]);
  await f.request('scan');const first=f.messages.findLast(m=>m.event?.type==='scan').event;
  assert.deepEqual(first.rows[0].ids,['icon','second']);assert.ok(first.rows[0].image);assert.deepEqual(first.targetPreviews.map(item=>item.key),['new']);assert.deepEqual(first.previewErrors,[]);
  assert.deepEqual(imported,['new']);assert.equal(exports,1);
  await f.request('scan');assert.deepEqual(imported,['new']);assert.equal(exports,1);assert.deepEqual(f.swaps,[]);
  await f.request('clear-preview-cache');await f.request('scan');assert.equal(exports,2);assert.deepEqual(imported,['new']);
  await f.request('flush-previews');const restored=fixture();restored.api.clientStorage=f.api.clientStorage;
  restored.setImports(async()=>{assert.fail('a persisted thumbnail should not import the component');});restored.context();await restored.request('ready');await restored.request('scan');
  assert.equal(restored.messages.findLast(m=>m.event?.type==='scan').event.targetPreviews[0].image,first.targetPreviews[0].image);
});
test('a failed target preview keeps the result rows and successful thumbnails available',async()=>{
  const f=fixture();f.catalogs.default.oldIcons.push({key:'old2',name:'Second'});f.catalogs.default.newIcons.push({key:'bad',name:'Unavailable'});f.catalogs.default.mappings.push({oldKey:'old2',newKey:'bad'});
  const second=Object.assign({},f.icon,{id:'second',getMainComponentAsync:async()=>({key:'old2'})});f.frame.findAllWithCriteria=()=>[f.icon,second];
  f.setImports(async key=>{if(key==='bad')throw Error('Preview import unavailable');return{key,children:[],exportAsync:async()=>new Uint8Array([1])};});
  f.context();await f.request('scan');const scan=f.messages.findLast(m=>m.event?.type==='scan').event;
  assert.equal(scan.rows.length,2);assert.deepEqual(scan.targetPreviews.map(item=>item.key),['new']);assert.deepEqual(scan.previewErrors,[{key:'bad',text:'Preview import unavailable'}]);assert.deepEqual(f.swaps,[]);
});
test('a failed export during scanning can recover with a fresh component on visible-preview retry',async()=>{
  const f=fixture();let imports=0;
  f.setImports(async key=>{const attempt=++imports;return{key,children:[],exportAsync:async()=>{if(attempt===1)throw Error('temporary export failure');return new Uint8Array([1]);}};});
  f.context();await f.request('scan');assert.equal(f.messages.findLast(m=>m.event?.type==='scan').event.previewErrors.length,1);
  await f.request('preview',{key:'new',refresh:true});assert.equal(imports,2);assert.ok(f.messages.findLast(m=>m.event?.type==='preview').event.image);
});
test('source and target PNGs share a maximum of four concurrent exports',async()=>{
  const f=fixture();let active=0,peak=0,exports=0;
  const exportAsync=async()=>{active++;exports++;peak=Math.max(peak,active);await new Promise(resolve=>setImmediate(resolve));active--;return new Uint8Array([1]);};
  const icons=Array.from({length:6},(_,i)=>Object.assign({},f.icon,{id:'source'+i,exportAsync,getMainComponentAsync:async()=>({key:'old'+i})}));
  Object.assign(f.catalogs.default,{oldIcons:icons.map((_,i)=>({key:'old'+i,name:'Old '+i})),newIcons:icons.map((_,i)=>({key:'new'+i,name:'New '+i})),mappings:icons.map((_,i)=>({oldKey:'old'+i,newKey:'new'+i}))});
  f.frame.findAllWithCriteria=()=>icons;f.setImports(async key=>({key,children:[],exportAsync}));f.context();await f.request('scan');
  assert.equal(exports,12);assert.ok(peak>1 && peak<=4);assert.equal(active,0);assert.equal(f.messages.findLast(m=>m.event?.type==='scan').event.targetPreviews.length,6);
});
test('selection invalidation during target preparation never publishes the old result',async()=>{
  const f=fixture();f.setImports(async key=>{f.api.currentPage.selection=[{id:'other'}];f.bridge.selectionChanged();return{key,children:[],exportAsync:async()=>new Uint8Array([1])};});
  f.context();await f.request('scan');assert.equal(f.messages.some(m=>m.event?.type==='scan'),false);assert.equal(f.bridge.busy(),false);assert.deepEqual(f.swaps,[]);
});
test('only visible picker requests remain queued and duplicate tiles retain a shared request',async()=>{
  const f=historyClient(false);f.client.preview('blocker');
  const one=f.client.watchPreview('new'),two=f.client.watchPreview('new'),hidden=f.client.watchPreview('manual');hidden();one();
  await Promise.resolve();f.settle();assert.equal(f.sent.filter(m=>m.operation==='preview' && m.payload.key==='new').length,1);assert.equal(f.sent.some(m=>m.operation==='preview' && m.payload.key==='manual'),false);two();
});
test('cancelled queued tiles do not exhaust retry attempts and a visible tile gets priority',async()=>{
  const f=historyClient(false);f.client.preview('blocker');
  for(let i=0;i<4;i++){const release=f.client.watchPreview('new');release();}
  const keep=f.client.watchPreview('manual'),show=f.client.watchPreview('new');await Promise.resolve();f.settle();
  const keys=f.sent.filter(m=>m.operation==='preview').map(m=>m.payload.key);assert.deepEqual(keys,['blocker','new','manual']);keep();show();
});
test('cache clearing reloads only selected result targets rather than the entire catalog',()=>{
  const f=historyClient(false);f.feed({type:'scan',rows:f.rows,targetPreviews:[{key:'new',image:'prepared'}]});
  f.feed({type:'preview-cache-reset'});f.settle();assert.equal(f.client.getState().previewGeneration,1);
  assert.deepEqual(f.sent.filter(m=>m.operation==='preview').map(m=>m.payload.key),['new']);
});

test('review receives only confirmed IDs from the active replacement, including partial success',()=>{
 const sent=[],removed=[];let undos=0;
 const client=createReglyphClient({send:message=>sent.push(message),onReplaced:ids=>removed.push(ids),onUndo:()=>undos++});
 client.setContext({channelId:'b2b',pickerLabel:'iOS'});client.open();
 const feed=(event,request=sent.findLast(message=>message.type==='reglyph-request'))=>client.accept({type:'reglyph-event',schemaVersion:p.SCHEMA,revision:request.revision,requestId:request.requestId,event});
 const settle=()=>{let job;while((job=sent.findLast(message=>message.type==='reglyph-request'&&!message.settled))){job.settled=true;client.accept({type:'reglyph-result',schemaVersion:p.SCHEMA,revision:job.revision,requestId:job.requestId});}};
 feed({type:'catalog',catalog:{scenarioId:'default',newIcons:[{key:'new'}]}});settle();
 const rows=[{oldKey:'old',newKey:'new',ids:['success','failed'],name:'Old'}];
 feed({type:'scan',rows,observedRows:[]});client.replace();
 const job=sent.findLast(message=>message.operation==='replace');assert(job);
 const event={type:'done',replaced:1,failed:1,completedIds:['success','failed','outside','success'],remainingRows:[Object.assign({},rows[0],{ids:['failed']})]};
 feed(event,Object.assign({},job,{requestId:'reglyph-other'}));assert.deepEqual(removed,[]);
 feed(event,job);assert.deepEqual(removed,[['success']]);settle();
 client.undo();feed({type:'undo-complete'});assert.equal(undos,1);settle();
});

test('review handoff prepares only accepted IDs in original roots, with no selection rescan or automatic swap',async()=>{
 const calls=[];
 const f=fixture(undefined,(runId,platform)=>{calls.push([runId,platform]);return {page:f.api.currentPage,roots:[f.frame],candidates:[{id:'icon',key:'old'}]};});
 f.frame.findAllWithCriteria=criteria=>{assert.deepEqual(criteria,{types:['TEXT']});return [];};
 const unrelated={id:'unrelated',type:'FRAME',name:'Other',parent:f.api.currentPage};f.api.currentPage.selection=[unrelated];
 f.context();await f.request('ready');assert.equal((await f.request('review',{runId:'accepted-review'})).error,null);
 assert.deepEqual(calls,[['accepted-review','iOS']]);assert.deepEqual(f.swaps,[]);
 assert.equal(f.api.currentPage.selection[0],unrelated);
 const scan=f.messages.findLast(m=>m.event?.type==='scan').event;
 assert.equal(scan.scopeName,'Исходный фрейм');assert.deepEqual(scan.rows[0].ids,['icon']);assert.equal(scan.rows[0].newKey,'new');
 await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});assert.deepEqual(f.swaps,['new']);
 await f.request('review',{runId:'accepted-review'});assert.equal(f.messages.findLast(m=>m.event?.type==='scan').event.rows.length,0);
});
test('review handoff rejects moved/changed sources and unavailable runs and preserves service policy',async()=>{
 for(const mode of ['missing-run','moved','changed','services']){
  const f=fixture(undefined,()=>{if(mode==='missing-run')throw Error('Review unavailable');return {page:f.api.currentPage,roots:[f.frame],candidates:[{id:'icon',key:'old'}],servicePattern:mode==='services'};});
  f.context();await f.request('ready');
  if(mode==='moved')f.icon.parent={id:'other',type:'FRAME',parent:f.api.currentPage};
  if(mode==='changed')f.icon.swapComponent({key:'unexpected-old'});
  const count=f.swaps.length;await f.request('review',{runId:'old-review'});assert.equal(f.swaps.length,count);
  if(mode==='services')assert(f.messages.some(m=>m.event?.type==='services-pattern-required'));
  else assert(f.messages.some(m=>m.event?.type==='error'));
 }
});
test('client queues review preparation after ready and never starts replacement automatically',()=>{
 const sent=[];const client=createReglyphClient({send:message=>sent.push(message)});
 client.setContext({channelId:'b2b',pickerLabel:'iOS'});client.openReview('accepted-review');
 const ready=sent.findLast(m=>m.type==='reglyph-request');assert.equal(ready.operation,'ready');
 client.accept({type:'reglyph-event',schemaVersion:p.SCHEMA,revision:ready.revision,requestId:ready.requestId,event:{type:'catalog',catalog:{scenarioId:'default',newIcons:[]}}});
 client.accept({type:'reglyph-result',schemaVersion:p.SCHEMA,revision:ready.revision,requestId:ready.requestId});
 const review=sent.findLast(m=>m.type==='reglyph-request');assert.equal(review.operation,'review');assert.deepEqual(review.payload,{runId:'accepted-review'});
 assert.equal(client.getState().status,'scanning');assert(!sent.some(m=>m.operation==='scan'||m.operation==='replace'));
});

test('a review-prepared plan still refuses a source changed before replacement',async()=>{
 const f=fixture(undefined,()=>({page:f.api.currentPage,roots:[f.frame],candidates:[{id:'icon',key:'old'}]}));
 f.context();await f.request('ready');await f.request('review',{runId:'accepted-review'});
 f.icon.swapComponent({key:'edited-after-preview'});const before=f.swaps.length;
 await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});
 assert.equal(f.swaps.length,before);assert(f.messages.some(m=>m.event?.type==='error'&&m.event.requestType==='replace'));
});

test('review handoff rechecks live Services titles before preparation and before replacement',async()=>{
 for(const mode of ['before','after','hidden','unverified','unreadable']){
  const detection={containers:[],iconViewSets:[],serviceHeaderSets:[{key:'header-set'}]};
  const f=fixture(detection,()=>({page:f.api.currentPage,roots:[f.frame],candidates:[{id:'icon',key:'old'}],servicePattern:false}));
  const title={id:'title',type:'TEXT',name:'_title',characters:mode==='after'?'Каталог':'Сервисы',visible:mode!=='hidden'};
  const header={id:'header',type:'INSTANCE',parent:f.frame,visible:true,getMainComponentAsync:async()=>{
   if(mode==='unreadable')throw Error('Header unavailable');
   return {key:'header',parent:{type:'COMPONENT_SET',key:mode==='unverified'?'other-set':'header-set'}};
  },findAllWithCriteria:()=>[title]};title.parent=header;
  f.frame.findAllWithCriteria=criteria=>criteria.types[0]==='TEXT'?[title]:[f.icon,header];
  f.context();await f.request('ready');await f.request('review',{runId:'review-before-title-change'});
  if(mode==='before'){
   assert(f.messages.some(m=>m.event?.type==='services-pattern-required'));
   await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});assert.deepEqual(f.swaps,[]);
   continue;
  }
  if(mode==='unreadable'){
   assert(f.messages.some(m=>m.event?.type==='error'&&m.event.requestType==='review'));assert.deepEqual(f.swaps,[]);continue;
  }
  assert(f.messages.some(m=>m.event?.type==='scan'));
  if(mode==='after')title.characters='Сервисы';
  await f.request('replace',{choices:[{oldKey:'old',newKey:'new'}]});
  if(mode==='after'){
   assert.deepEqual(f.swaps,[]);assert.match(f.messages.findLast(m=>m.event?.type==='error').event.text,/сервисов/);
  }else assert.deepEqual(f.swaps,['new']);
 }
});

test('opening ReGlyph twice waits for the same pending catalog instead of losing the scan',async()=>{
 const sent=[],client=createReglyphClient({send:m=>sent.push(m)});client.setContext({channelId:'b2b',pickerLabel:'iOS'});
 const first=client.open(),second=client.open();assert.equal(first,second);assert.equal(sent.filter(m=>m.operation==='ready').length,1);
 let started=false;const scan=Promise.resolve(second).then(()=>{started=true;return client.start();});await Promise.resolve();assert.equal(started,false);
 const ready=sent.find(m=>m.operation==='ready');client.accept({type:'reglyph-event',schemaVersion:p.SCHEMA,revision:ready.revision,requestId:ready.requestId,event:{type:'catalog',catalog:{scenarioId:'default',oldIcons:[],newIcons:[{key:'new',name:'Icon'}],observedIcons:[],mappings:[]}}});
 client.accept({type:'reglyph-result',schemaVersion:p.SCHEMA,revision:ready.revision,requestId:ready.requestId,error:null});const flush=sent.find(m=>m.operation==='flush-previews');if(flush)client.accept({type:'reglyph-result',schemaVersion:p.SCHEMA,revision:flush.revision,requestId:flush.requestId,error:null});await scan;
 assert.equal(started,true);assert(sent.some(m=>m.operation==='scan'));
});

test('cancelCheck invalidates an icon scan but refuses to interrupt replacement',()=>{
 const sent=[],client=createReglyphClient({send:m=>sent.push(m)});client.setContext({channelId:'b2b',pickerLabel:'iOS'});client.start();const scan=sent.at(-1);assert.equal(client.cancelCheck(),true);assert(sent.at(-1).revision>scan.revision);client.accept({type:'reglyph-event',schemaVersion:p.SCHEMA,requestId:scan.requestId,revision:scan.revision,event:{type:'scan',rows:[{oldKey:'stale'}],observedRows:[]}});assert.deepEqual(client.getState().rows,[]);
 const h=historyClient();h.client.replace();assert.equal(h.client.cancelCheck(),false);
});


test('Desktop handoff reuses audited instances across four nested glyphs without searching the entire page',async()=>{
  let f;
  const captured=new Map();
  f=desktopFixture(['16','16','16','16'],()=>({
    page:f.api.currentPage,roots:[f.frame],candidates:f.records.map(({glyph})=>({id:glyph.id,key:'old'})),
    readMain:async node=>captured.get(node.id)
  }));
  const calls=[];
  f.frame.findAllWithCriteria=({types})=>{calls.push(types);return [];};
  f.api.currentPage.findAllWithCriteria=f.frame.findAllWithCriteria;
  const imports=[];
  const load=f.api.importComponentByKeyAsync;
  f.api.importComponentByKeyAsync=async key=>{imports.push(key);return load(key);};
  for(const {owner,slot,glyph} of f.records){
    for(const node of [owner,slot,glyph]){
      captured.set(node.id,await node.getMainComponentAsync());
      node.getMainComponentAsync=async()=>{throw Error('Figma cannot read this instance again');};
    }
  }
  await f.request('ready');
  await f.request('review',{runId:'web-audit'});
  const scan=f.messages.findLast(m=>m.event?.type==='scan').event;
  assert.deepEqual(scan.rows.map(row=>row.newKey),['new20','new20','new20','new20']);
  assert.equal(scan.unreadable,0);
  assert.deepEqual(imports,['new20']);
  assert.deepEqual(calls,[]);
  assert.deepEqual(f.writes,[]);
  await f.replace(scan.rows);
  assert.deepEqual(f.writes,[]);
  assert.deepEqual(f.undoEvents,[]);
  assert.match(f.messages.findLast(m=>m.event?.type==='error').event.text,/Figma cannot read this instance again/);
});

test('Desktop preview resolves a local library target by ID and verifies its key',async()=>{
  for(const key of ['new20','different']){
    const f=desktopFixture(['16']);
    f.api.fileKey='library';
    Object.assign(f.icons[0],{nodeId:'1:2',url:'https://www.figma.com/design/library/Icons?node-id=1-2'});
    const read=f.api.getNodeByIdAsync;
    const local={id:'1:2',key,type:'COMPONENT',children:[],exportAsync:async()=>new Uint8Array([1])};
    f.api.getNodeByIdAsync=async id=>id===local.id?local:read(id);
    const imports=[];
    const load=f.api.importComponentByKeyAsync;
    f.api.importComponentByKeyAsync=async id=>{imports.push(id);return load(id);};
    await f.scan();
    assert.deepEqual(imports,key==='new20'?[]:['new20']);
    assert.equal(f.messages.findLast(m=>m.event?.type==='scan').event.targetPreviews.length,1);
  }
});

test('Desktop review handoff opens only audited IDs in accepted roots and performs no automatic write',async()=>{
 let f;const reads=[];
 f=desktopFixture(['16','40'],(runId,platform)=>{reads.push([runId,platform]);return {page:f.api.currentPage,roots:[f.frame],candidates:[{id:f.records[0].glyph.id,key:'old'}]};});
 const other={id:'other',type:'FRAME',parent:f.api.currentPage};f.api.currentPage.selection=[other];
 await f.request('ready');const marker=f.messages.length;const result=await f.request('review',{runId:'web-audit'});assert.equal(result.error,null);assert.equal(f.messages.slice(marker).find(m=>m.event?.type==='error'),undefined);
 assert.deepEqual(reads,[['web-audit','Desktop']]);assert.deepEqual(f.writes,[]);assert.deepEqual(f.swaps,[]);
 assert.deepEqual(f.api.currentPage.selection,[other]);
 const rows=f.messages.findLast(m=>m.event?.type==='scan').event.rows;assert.equal(rows.length,1);assert.equal(rows[0].newKey,'new20');assert.deepEqual(rows[0].ids,[f.records[0].glyph.id]);
 await f.replace(rows);assert.equal(f.result().replaced,1);assert.equal(f.result().failed,0);assert.equal((await f.records[1].glyph.getMainComponentAsync()).key,'old');
});
test('Desktop review rejects changed or moved audited sources before preparing replacements',async()=>{
 for(const changed of ['identity','containment','missing-run']){
  let f;f=desktopFixture(['16'],()=>{if(changed==='missing-run')throw Error('Review unavailable');return {page:f.api.currentPage,roots:[f.frame],candidates:[{id:f.records[0].glyph.id,key:changed==='identity'?'other-old':'old'}]};});
  await f.request('ready');if(changed==='containment')f.records[0].owner.parent={id:'outside',type:'FRAME',parent:f.api.currentPage};
  const before=f.messages.length;await f.request('review',{runId:'web-audit'});assert(f.messages.slice(before).some(m=>m.event?.type==='error'));assert.deepEqual(f.writes,[]);assert.deepEqual(f.swaps,[]);
  assert.equal(f.messages.slice(before).some(m=>m.event?.type==='scan'),false);
 }
});
test('Desktop review still checks actual source identity immediately before replacement',async()=>{
 let f;f=desktopFixture(['16'],()=>({page:f.api.currentPage,roots:[f.frame],candidates:[{id:f.records[0].glyph.id,key:'old'}]}));
 await f.request('ready');assert.equal((await f.request('review',{runId:'web-audit'})).error,null);
 const rows=f.messages.findLast(m=>m.event?.type==='scan').event.rows;
 f.records[0].slot.componentProperties[f.records[0].binding()].value='component-placeholder';
 await f.replace(rows);assert.deepEqual(f.writes,[]);assert.notEqual(f.result()?.replaced,1);
});
