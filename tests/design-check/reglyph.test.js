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

function desktopFixture(sizes) {
  const f=fixture(), set=key=>({key,type:'COMPONENT_SET'});
  const iconView=set('f188fb1de981b2f32966f4844a4b10cffdb81c35');
  const contentSet=set('913a526e98f177533ca3e4495d6658d0120e6afe');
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
  addButton('32',defaultButton,4,[['left','Icon-16',true],['right','Icon-16',false]]);
  addButton('40',invertedButton,5,[['left','Icon-16',true]]);
  addButton('48','other-button',6,[visibleIcon('left')]);
  addButton('32',defaultButton,7,[['left','Icon-16',true,false]]);
  const read=f.api.getNodeByIdAsync;
  f.api.getNodeByIdAsync=async id=>nodes.get(id) || read(id);
  f.frame.findAllWithCriteria=()=>Array.from(slotsById.values()).flatMap(slot=>slot.findAllWithCriteria());
  const expected=['button0left','button0right','button1left','button2left','button3right'];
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
  const bindings=new Map([['Icon 24',icon24],['Icon 16',icon16],['icon-20',icon20]]);
  const slotFamily={type:'COMPONENT_SET',key:'f0785570ddd700bd5df6b5397f102330e569d63e',
    componentPropertyDefinitions:{Type:{variantOptions:['Icon 24','Icon 16','icon-20','Spinner 16']}}};
  const nodes=new Map(), slots=[];
  const inputs=[
    ['Icon 24',desktop,'old'],['icon-20',inverted,'old'],['Icon 16',desktop,'old'],
    ['icon-20',desktop,'new20'],['Spinner 16',desktop,'old'],
    ['Icon 16','dcb21d955300bfad6b7a4ea275cdd08fe121825e','old'],
    ['Icon 24',inverted,'old'],['Icon 16',inverted,'old']
  ];
  for (const [index,[type,set,source]] of inputs.entries()) {
    const owner={id:'icon-button'+index,type:'INSTANCE',parent:f.frame,x:0,y:0,width:24,height:24,
      componentProperties:{Size:{value:'24'}},getMainComponentAsync:async()=>({parent:{type:'COMPONENT_SET',key:set}})};
    const size=type==='Icon 24'?24:16;
    const props={Type:{type:'VARIANT',value:type}};
    for (const property of bindings.values()) props[property]={type:'INSTANCE_SWAP',value:'component-placeholder'};
    const active=()=>bindings.get(props.Type.value) || icon24;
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
    ['icon-button-glyph6:Icon 24','new24'],['icon-button-glyph7:Icon 16','new20']
  ]);
  await f.replace(rows);
  assert.equal(f.result().replaced,5);
  assert.deepEqual(f.writes,[
    [0,{[icon24]:'component-new24'}],[1,{[icon20]:'component-new20'}],
    [2,{Type:'icon-20'}],[2,{[icon20]:'component-new20'}],
    [6,{[icon24]:'component-new24'}],[7,{Type:'icon-20'}],[7,{[icon20]:'component-new20'}]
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
