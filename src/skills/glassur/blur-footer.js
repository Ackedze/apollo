/* A footer is an editable frame, not a library component swap. */
function createGlassyBlurFooter(figma,catalog,{guard=()=>{}}={}){
  const config=catalog.patterns?.find(p=>p.kind==='blur-footer');
  const createVariables=typeof createGlassySpacingVariables==='function'?createGlassySpacingVariables:require('./spacing-variables.js').createGlassySpacingVariables;
  const spacingVariables=createVariables(figma,catalog.spacingVariables);
  const targetKey=config?.target.key,shown=n=>n.visible!==false&&n.opacity!==0&&n.layoutPositioning!=='ABSOLUTE';
  const keys=new Set([...catalog.sources.filter(s=>s.family==='keyboards'),...catalog.targets.filter(s=>s.id===config?.keyboardFamilyId)].flatMap(s=>[s.key,...s.variants.map(v=>v.key)]).concat(config?.extraKeyboardKeys||[]));
  const footerName=n=>n?.type==='FRAME'&&n.name.toLowerCase()===config?.footerName.toLowerCase();
  function keyboardName(n){
    if(!n)return false;
    if(n.type==='INSTANCE')return config.keyboardNameHints.some(h=>h==='numeric'?n.name.toLowerCase()===h:n.name.toLowerCase().includes(h));
    const children=n.type==='FRAME'?n.children.filter(shown):[];
    return children.length===1&&keyboardName(children[0]);
  }
  function candidate(n){
    if(!config||n?.type!=='FRAME')return false;
    const flow=n.children?.filter(shown)||[];
    return config.frameNames.some(name=>name.toLowerCase().replace(/\s/g,'')===n.name.toLowerCase().replace(/\s/g,''))||(flow.length===2&&flow.some(footerName)&&flow.some(keyboardName));
  }
  function need(ok,message){if(!ok)throw Object.assign(new Error(message),{code:'blur-footer-structure'});}
  async function readMain(n){const m=await n.getMainComponentAsync();guard();return m;}
  async function readNode(id){const n=await figma.getNodeByIdAsync(id);guard();return n;}
  async function keyboard(n){
    if(!n||!shown(n))return false;
    if(n.type==='INSTANCE'){const m=await readMain(n);return keys.has(m?.key)||keys.has(m?.parent?.key);}
    if(n.type==='FRAME'){
      const children=n.children.filter(shown);
      if(children.length===1)return keyboard(children[0]);
    }
    return false;
  }
  function fills(mode){return config.fills[mode];}
  function sameFills(actual,expected){return actual.length===expected.length&&actual.every((p,i)=>{const q=expected[i];return p.type===q.type&&p.visible!==false&&(p.blendMode||'NORMAL')===q.blendMode&&Math.abs((p.opacity??1)-q.opacity)<.00001&&['r','g','b'].every(k=>Math.abs(p.color[k]-q.color[k])<.00001);});}
  const lgKeyboardKeys=new Set(catalog.targets.filter(s=>s.id===config?.keyboardFamilyId).flatMap(s=>[s.key,...s.variants.map(v=>v.key)]));
  async function keyboardBackgrounds(root){
    if(root?.type!=='INSTANCE')return[];
    const main=await readMain(root);
    if(!lgKeyboardKeys.has(main?.key)&&!lgKeyboardKeys.has(main?.parent?.key))return[];
    const surfaces=[{node:root,fills:main.fills}];
    for(let i=0;i<main.children.length;i++){
      const template=main.children[i];
      if(template.type!=='FRAME'||!template.fills.some(p=>p.boundVariables?.color?.id?.includes(config.keyboardBackgroundVariableKey)))continue;
      const background=root.children[i];need(background?.type==='FRAME','Не определён штатный фон LG Keyboard');
      surfaces.push({node:background,fills:template.fills});
    }
    return surfaces.filter(s=>JSON.stringify(s.node.fills)!==JSON.stringify(s.fills)).map(s=>({nodeId:s.node.id,fills:s.fills}));
  }
  async function plan(n,appearance){
    guard();need(candidate(n),'Не определён контейнер паттерна BlurFooter');
    for(let p=n.parent;p;p=p.parent)need(!['INSTANCE','COMPONENT','COMPONENT_SET'].includes(p.type),'Для перестройки BlurFooter нужен редактируемый фрейм вне экземпляра компонента');
    const unwrap=[],outside=[],flow=n.children.filter(shown),inner=flow.filter(footerName);
    if(inner.length){
      need(inner.length===1&&flow.length===2,'Внешний контейнер BlurFooter содержит посторонние блоки');
      const other=flow.find(x=>x!==inner[0]);need(await keyboard(other),'Рядом с BlurFooter не определена клавиатура');unwrap.push(inner[0].id);
      if(other.type==='FRAME'){need(!other.fills.length&&!other.effects.length,'У обёртки клавиатуры есть отдельное оформление');unwrap.push(other.id);}
    }else{
      for(const child of flow)if(child.type==='FRAME'&&await keyboard(child)){need(!child.fills.length&&!child.effects.length,'У обёртки клавиатуры есть отдельное оформление');unwrap.push(child.id);}
      const siblings=n.parent?.children||[],next=siblings[siblings.indexOf(n)+1];
      if(footerName(n)&&await keyboard(next)){
        need(n.parent.type==='FRAME','Нельзя объединить соседнюю клавиатуру с BlurFooter');
        if(next.type==='FRAME')need(!next.fills.length&&!next.effects.length,'У обёртки клавиатуры есть отдельное оформление');
        outside.push(next.id);if(next.type==='FRAME')unwrap.push(next.id);
      }
    }
    const mode=appearance?.mode||([n,...inner].some(x=>sameFills(x.fills,fills('Dark')))?'Dark':'Light');
    const expected=[];for(const child of [...n.children,...outside.map(id=>n.parent.children.find(x=>x.id===id))])expected.push(...(unwrap.includes(child.id)?child.children.map(x=>x.id):[child.id]));
    const keyboardSurfaces=[],zeroButtonBottom=[];
    for(const id of expected){
      const child=await readNode(id);
      if(await keyboard(child))keyboardSurfaces.push(...await keyboardBackgrounds(child));
      if(child?.type==='INSTANCE'&&child.paddingBottom===config.buttonBottomPadding){
        const main=await readMain(child),owner=main?.parent?.type==='COMPONENT_SET'?main.parent:main;
        if((config.buttonFamilies||[]).some(key=>key===main?.key||key===owner?.key)||(owner?.name||'').startsWith(config.buttonNamePrefix))zeroButtonBottom.push(id);
      }
    }
    const effect=n.effects,styleMatches=sameFills(n.fills,fills(mode))&&effect.length===1&&effect[0].type==='BACKGROUND_BLUR'&&effect[0].visible!==false&&effect[0].radius===config.blurRadius;
    const layoutMatches=n.layoutMode==='VERTICAL'&&n.itemSpacing===0&&['paddingTop','paddingBottom','paddingLeft','paddingRight'].every(k=>n[k]===0)&&n.layoutSizingVertical==='HUG';
    return{mode,unwrap,outside,expected,keyboardSurfaces,zeroButtonBottom,children:n.children.map(x=>x.id),changed:n.name!==config.footerName||!styleMatches||!layoutMatches||unwrap.length>0||outside.length>0||keyboardSurfaces.length>0||zeroButtonBottom.length>0};
  }
  async function apply(n,p){
    let mutated=false;try{guard();
    const expectedNodes=[];for(const id of p.expected){const child=await readNode(id);need(child&&!child.removed,'Изменилось содержимое BlurFooter');expectedNodes.push(child);}
    let bottom=n.y+n.height;
    for(const id of p.outside){const sibling=await readNode(id);bottom=Math.max(bottom,sibling.y+sibling.height);}
    for(let i=0;i<expectedNodes.length;i++){guard();mutated=true;n.insertChild(i,expectedNodes[i]);}
    for(const id of p.unwrap){const old=await readNode(id);need(old.children.length===0,'Не удалось сохранить содержимое обёртки BlurFooter');old.remove();}
    guard();mutated=true;n.name=config.footerName;n.layoutMode='VERTICAL';n.counterAxisAlignItems='MIN';n.primaryAxisAlignItems='MIN';
    for(const k of ['paddingTop','paddingBottom','paddingLeft','paddingRight','itemSpacing'])spacingVariables.set(n,k,0);
    n.fills=fills(p.mode);n.effects=[{type:'BACKGROUND_BLUR',visible:true,radius:config.blurRadius,blurType:'NORMAL'}];n.layoutSizingVertical='HUG';
    for(const s of p.keyboardSurfaces||[]){const background=await readNode(s.nodeId);need(background&&!background.removed,'Изменился фон клавиатуры BlurFooter');background.fills=s.fills;need(JSON.stringify(background.fills)===JSON.stringify(s.fills),'Не восстановлен штатный фон LG Keyboard');}
    for(const id of p.zeroButtonBottom||[]){const button=await readNode(id);need(button?.paddingBottom===config.buttonBottomPadding,'Изменился нижний отступ кнопки BlurFooter');spacingVariables.set(button,'paddingBottom',0);need(button.paddingBottom===0,'Не сброшен нижний отступ кнопки BlurFooter');}
    for(const child of n.children)if(shown(child))child.layoutSizingHorizontal='FILL';
    if(n.parent?.layoutMode&&n.parent.layoutMode!=='NONE'&&n.layoutPositioning!=='ABSOLUTE')n.layoutSizingHorizontal='FILL';
    else n.y=bottom-n.height;
    need(JSON.stringify(n.children.map(x=>x.id))===JSON.stringify(p.expected),'Не сохранился порядок элементов BlurFooter');
    need(sameFills(n.fills,fills(p.mode)),'Не подтвердился цвет BlurFooter');
    return{nodeId:n.id,mode:p.mode,children:p.expected,removedWrappers:p.unwrap,restoredKeyboardBackgrounds:(p.keyboardSurfaces||[]).map(s=>s.nodeId),zeroedButtonBottom:p.zeroButtonBottom||[]};
    }catch(error){error.mutated=mutated;throw error;}
  }
  return{candidate,plan,prepare:async()=>{await spacingVariables.prepare([0]);guard();},apply,targetKey,clearNodeCaches:()=>spacingVariables.clear()};
}
if(typeof module!=='undefined')module.exports={createGlassyBlurFooter};
