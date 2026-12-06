/* ResultScreen owns its descendants; only the approved glass axis changes. */
function createGlassyResultScreen(figma,config,{identity,guard=()=>{},rule}){
  figma.skipInvisibleInstanceChildren=false;
  const glass=rule.glassProperty,preset=rule.presetProperty;
  const need=(ok,code,message)=>{if(!ok)throw Object.assign(new Error(message),{code});};
  const values=p=>Object.fromEntries(Object.entries(p||{}).map(([k,v])=>[k,v&&typeof v==='object'&&'value'in v?v.value:v]));
  function nodes(root){const q=[{n:root,path:[]}];for(let i=0;i<q.length;i++){const {n,path}=q[i];for(let j=0;j<(n.children?.length||0);j++)q.push({n:n.children[j],path:[...path,j]});}return q;}
  function digest(data){const text=JSON.stringify(data);let h=2166136261;for(let i=0;i<text.length;i++)h=Math.imul(h^text.charCodeAt(i),16777619);return text.length+':'+(h>>>0).toString(16);}
  async function properties(n){
    const result={};
    for(const [k,p]of Object.entries(n.componentProperties)){
      let value=p.value;
      if(p.type==='INSTANCE_SWAP'){const main=await figma.getNodeByIdAsync(value);need(main?.key,'result-screen-swap-unresolved','Не определён выбранный вложенный компонент ResultScreen');value=main.key;}
      result[k]={type:p.type,value};
    }
    return result;
  }
  async function snapshot(root){
    const rows=[];
    for(const {n,path}of nodes(root)){
      const row={path,type:n.type,visible:n.visible,opacity:n.opacity};
      if(n.type==='INSTANCE'){row.identity=await identity(n);row.properties=await properties(n);}
      if(n.type==='TEXT')row.characters=n.characters;
      if('fills'in n&&n.fills!==figma.mixed)row.images=n.fills.filter(p=>p.type==='IMAGE');
      rows.push(row);
    }
    return digest(rows);
  }
  async function overrides(root,recorded){
    const indexed=nodes(root),result=[];
    for(const item of recorded||root.overrides||[]){
      const entry=recorded?indexed.find(x=>JSON.stringify(x.path)===JSON.stringify(item.path)):indexed.find(x=>x.n.id===item.id);
      need(entry,'result-screen-override-node','Не найдена вложенность с пользовательскими настройками ResultScreen');
      const {n,path}=entry;if(path[0]===4||path[0]===5)continue;
      const fields=item.fields||item.overriddenFields;
      const row={path,fields,values:{}};
      for(const field of fields){
        if(!path.length&&['componentProperties','mainComponent'].includes(field))continue;
        if(field==='styledTextSegments'&&n.type==='TEXT'&&n.getStyledTextSegments)row.values[field]=n.getStyledTextSegments(['fontName','fontSize','fills','textDecoration','letterSpacing','lineHeight']);
        else if(field==='mainComponent')row.values[field]=(await identity(n)).mainKey;
        else if(field==='componentProperties')row.values[field]=await properties(n);
        else{need(field in n&&n[field]!==figma.mixed,'result-screen-override-unsupported','Не поддержана пользовательская настройка ResultScreen: '+field);row.values[field]=n[field];}
      }
      result.push(row);
    }
    return result;
  }
  function structure(n){need(n.children?.length>=6&&n.children.length<=7&&n.children[0].type==='FRAME'&&n.children.slice(1).every(c=>c.type==='INSTANCE'),'result-screen-structure','Изменилась структура ResultScreen: нужна проверка соответствий');}
  async function content(n){const result=[];for(let i=0;i<n.children.length;i++)if(i!==4&&i!==5)result.push(await snapshot(n.children[i]));return result;}
  async function audit(n){
    const id=await identity(n),p=values(n.componentProperties);
    need(!Object.values(n.componentProperties).some(v=>Object.keys(v.boundVariables||{}).length),'result-screen-bound-property','Свойство ResultScreen привязано к переменной: требуется отдельное правило переноса этой связи');
    need(id.setKey===config.key,'result-screen-identity','Это не утверждённое семейство ResultScreen');
    const source=config.variants.find(v=>v.key===id.mainKey);
    need(source&&p[glass]!=='True','result-screen-source','ResultScreen уже использует Liquid Glass или его вариант неизвестен');
    const chosen={...source.properties,...p};
    const presetName=config.definitions[preset].variantOptions.find(v=>v.toLowerCase()===String(chosen[preset]).toLowerCase());chosen[preset]=presetName;
    const targets=config.variants.filter(v=>v.properties[glass]==='True'&&v.properties[preset]===chosen[preset]&&v.properties.BlurEffect===chosen.BlurEffect);
    need(targets.length===1,'result-screen-variant','Нет однозначного LG-варианта ResultScreen для этого пресета и BlurEffect');
    for(const [k,v]of Object.entries(p))need((k==='👻 showCloseButton#113055:0'&&typeof v==='boolean')||config.definitions[k]&&((config.definitions[k].type==='BOOLEAN'&&typeof v==='boolean')||(config.definitions[k].type==='VARIANT'&&(k===preset?!!presetName:config.definitions[k].variantOptions.includes(v)))),'result-screen-property','Неизвестное свойство ResultScreen: '+k);
    const targetProperties={...p,[preset]:presetName,BlurEffect:chosen.BlurEffect,[glass]:'True'};
    if('👻 showCloseButton#113055:0'in targetProperties){targetProperties['CloseButton#121984:0']=targetProperties['👻 showCloseButton#113055:0'];delete targetProperties['👻 showCloseButton#113055:0'];}
    structure(n);
    const nav=n.children[4],np=values(nav.componentProperties),navIdentity=await identity(nav);
    need(navIdentity.setKey==='63ebc76450fc4eca2e3580eeec8951336937c046'&&['Empty','Title','TitleSubtitle'].includes(np.Type)&&(!np.Actions||np.Actions==='Empty'),'result-screen-navbar-content','В Navbar ResultScreen есть неподдерживаемые действия, индикатор или другой компонент');
    return{recipe:'result-screen',targetKey:targets[0].key,targetDefaults:Object.fromEntries(Object.entries(targetProperties).filter(([k])=>config.definitions[k].type==='BOOLEAN')),state:{properties:p,targetProperties,overrides:await overrides(n),content:await content(n),navbar:await snapshot(nav),close:await snapshot(n.children[5]),root:digest({name:n.name,fills:n.fills,effects:n.effects,bound:n.boundVariables,reactions:n.reactions,opacity:n.opacity,visible:n.visible})},manual:{},manualFields:[],missingFields:[],warnings:[]};
  }
  async function prepare(target,state){
    structure(target);
    if(state){const owner=target.parent?.type==='COMPONENT_SET'?target.parent:target;const defs=owner.componentPropertyDefinitions;for(const [k,v]of Object.entries(state.targetProperties))need(defs[k]&&(defs[k].type==='BOOLEAN'?typeof v==='boolean':defs[k].variantOptions?.includes(v)),'result-screen-target-property','В опубликованном LG ResultScreen нет согласованного свойства: '+k);}

    const nav=target.children[4],close=target.children[5],navMain=await nav.getMainComponentAsync(),closeMain=await close.getMainComponentAsync();
    need((await identity(nav)).setKey==='c4d0453bb48aff0aaaed1f8122167d3338ae0440'&&closeMain?.key==='0ca0276c921d86bf575acda3d3fd58bcbc0a4cec','result-screen-target-structure','Изменились штатные Navbar или крестик LG ResultScreen');
    return{navMain,closeMain,navProps:values(nav.componentProperties),navLayout:{x:nav.x,y:nav.y,width:nav.width,height:nav.height,horizontal:nav.layoutSizingHorizontal,vertical:nav.layoutSizingVertical}};
  }
  async function apply(n,state,target,prepared){
    const layout={width:n.width,height:n.height,horizontal:n.layoutSizingHorizontal,vertical:n.layoutSizingVertical};
    // No root removeOverrides: Figma preserves content overrides across this axis.
    guard();
    const componentUpdated=!(glass in n.componentProperties);
    if(componentUpdated)n.swapComponent(target);
    n.setProperties({[glass]:'True'});
    n.setProperties(state.targetProperties);
    if(n.width!==layout.width||n.height!==layout.height)n.resize(layout.width,layout.height);
    n.layoutSizingHorizontal=layout.horizontal;n.layoutSizingVertical=layout.vertical;
    structure(n);
    const nav=n.children[4];nav.removeOverrides();nav.swapComponent(prepared.navMain);nav.setProperties(prepared.navProps);
    const l=prepared.navLayout;
    if(nav.width!==l.width||nav.height!==l.height)nav.resize(l.width,l.height);
    if(nav.layoutSizingHorizontal!==l.horizontal)nav.layoutSizingHorizontal=l.horizontal;
    if(nav.layoutSizingVertical!==l.vertical)nav.layoutSizingVertical=l.vertical;
    if(nav.x!==l.x)nav.x=l.x;if(nav.y!==l.y)nav.y=l.y;
    n.children[5].removeOverrides();n.children[5].swapComponent(prepared.closeMain);
    const closeProp=Object.keys(config.definitions).find(k=>k.startsWith('CloseButton#'));n.children[5].visible=state.targetProperties[closeProp]??true;
    need(JSON.stringify(await overrides(n,state.overrides))===JSON.stringify(state.overrides),'result-screen-override-validation','Не сохранилась пользовательская настройка ResultScreen; замена отменяется');
    need(JSON.stringify(await content(n))===JSON.stringify(state.content),'result-screen-content-validation','После переключения стекла изменилось содержимое ResultScreen; замена отменяется');
    const actual=values(n.componentProperties);for(const [k,v]of Object.entries(state.targetProperties))need(actual[k]===v,'result-screen-property-validation','Не сохранилось свойство ResultScreen: '+k);
    need((await identity(n)).mainKey===target.key,'result-screen-target-validation','Не подтвердился LG ResultScreen');
    return{preservedContent:true,navbarText:'library-default',componentUpdated,glass:'True'};
  }
  return{audit,prepare,apply};
}
if(typeof module!=='undefined')module.exports={createGlassyResultScreen};
