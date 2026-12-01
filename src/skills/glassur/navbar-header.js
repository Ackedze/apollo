/* Composite Header keeps its extra rows; only the external segments are absorbed. */
function createGlassyNavbarHeader(){
  const need=(ok,code,message)=>{if(!ok)throw Object.assign(new Error(message),{code});};
  const copy=value=>JSON.parse(JSON.stringify(value));
  const shown=n=>n.visible!==false&&n.opacity!==0;
  function snapshot(header){
    const fields=['layoutMode','layoutPositioning','layoutSizingHorizontal','layoutSizingVertical','x','y','width','paddingTop','paddingBottom','paddingLeft','paddingRight','itemSpacing','counterAxisSpacing','primaryAxisAlignItems','counterAxisAlignItems','boundVariables','fills','effects'];
    const result={id:header.id,parentId:header.parent?.id,children:header.children.map(n=>({id:n.id,type:n.type,visible:n.visible,opacity:n.opacity,layoutPositioning:n.layoutPositioning,layoutSizingHorizontal:n.layoutSizingHorizontal,layoutSizingVertical:n.layoutSizingVertical,width:n.width,height:n.height,paddingTop:n.paddingTop,paddingBottom:n.paddingBottom,paddingLeft:n.paddingLeft,paddingRight:n.paddingRight}))};
    for(const field of fields)if(field in header)result[field]=header[field];
    if(header.layoutSizingVertical==='FIXED')result.height=header.height;
    return copy(result);
  }
  function plan(node,externalSegmentsId){
    const header=node.parent;if(!externalSegmentsId||header?.type!=='FRAME'||header.name!=='Header')return null;
    const children=header.children.filter(shown);if(children.length<=2)return null;
    need(header.layoutMode==='VERTICAL','navbar-composite-layout','Для составного Header нужен вертикальный Auto Layout');
    const flow=children.filter(c=>c.layoutPositioning!=='ABSOLUTE'),index=flow.indexOf(node);
    need(index>=0&&flow[index+1]?.id===externalSegmentsId,'navbar-composite-order','Сегменты должны идти сразу после Navbar: иначе изменится порядок элементов Header');
    return{containerId:header.id,sharedBackground:header.layoutPositioning==='ABSOLUTE',snapshot:snapshot(header)};
  }
  function surface(main){
    const q=[{n:main,depth:0}],matches=[];for(let i=0;i<q.length;i++){const {n,depth}=q[i];if(n.type==='FRAME'&&n.name==='Hard'&&shown(n)&&n.fills?.length&&n.effects?.some(e=>e.type==='BACKGROUND_BLUR'))matches.push(n);if('children'in n&&depth<2)for(const c of n.children)q.push({n:c,depth:depth+1});}
    need(matches.length===1,'navbar-header-background','Не определён штатный фон Scroll=True LG Navbar');
    return{fills:copy(matches[0].fills),effects:copy(matches[0].effects)};
  }
  async function clearBackgrounds(header){
    const cleared=[],seen=new Set();
    async function clear(n){
      if(seen.has(n.id||n))return;seen.add(n.id||n);
      if('fills'in n){if(n.setFillStyleIdAsync)await n.setFillStyleIdAsync('');n.fills=[];}
      if('effects'in n){if(n.setEffectStyleIdAsync)await n.setEffectStyleIdAsync('');n.effects=[];}
      need(!n.fills?.length&&!n.effects?.length,'navbar-header-child-background','Не удалось убрать отдельный фон элемента Header');
      if(n.id)cleared.push(n.id);
    }
    for(const root of header.children){
      if(!['FRAME','INSTANCE'].includes(root.type))continue;
      await clear(root);
      const q=[root];
      for(let i=0;i<q.length;i++)for(const child of q[i].children||[]){
        if(child.type==='INSTANCE'){
          // The segmented-control wrapper is a row; segment pills are content.
          if(!child.getMainComponentAsync)continue;
          const main=await child.getMainComponentAsync(),key=main?.parent?.type==='COMPONENT_SET'?main.parent.key:main?.key;
          if(key==='c22853a9141da109b05e3192650dc91a5be6f4e4'){await clear(child);q.push(child);}
          continue;
        }
        if(!['FRAME','SLOT','RECTANGLE'].includes(child.type))continue;
        if(/^(BackButton|Buttons|Button|Icon|IconView|Label|Title|Subtitle|Value|Badge)$/i.test(child.name||''))continue;
        if(/^(Background(?:Shape)?|BG|Hard)$/i.test(child.name||''))await clear(child);
        if('children'in child)q.push(child);
      }
    }
    return cleared;
  }
  async function apply(header,plan,background,absorbedId){
    const expected=plan.snapshot.children.filter(c=>c.id!==absorbedId).map(c=>c.id);
    need(header?.id===plan.containerId&&header.parent?.id===plan.snapshot.parentId&&JSON.stringify(header.children.map(c=>c.id))===JSON.stringify(expected),'navbar-header-changed','Изменился состав Header при переносе');
    for(const field of ['layoutMode','layoutPositioning','layoutSizingHorizontal','layoutSizingVertical','paddingTop','paddingBottom','paddingLeft','paddingRight','itemSpacing','counterAxisSpacing','primaryAxisAlignItems','counterAxisAlignItems'])if(field in plan.snapshot)need(header[field]===plan.snapshot[field],'navbar-header-layout','Изменились настройки отступов или Auto Layout Header');
    let clearedBackgrounds=[];
    if(plan.sharedBackground){
      need(background,'navbar-header-background','Не подготовлен фон LG Header');
      if(header.setFillStyleIdAsync)await header.setFillStyleIdAsync('');
      if(header.setEffectStyleIdAsync)await header.setEffectStyleIdAsync('');
      header.fills=copy(background.fills);header.effects=copy(background.effects);
      clearedBackgrounds=await clearBackgrounds(header);
      need(JSON.stringify(header.fills)===JSON.stringify(background.fills)&&JSON.stringify(header.effects)===JSON.stringify(background.effects),'navbar-header-background-validation','Не подтвердился фон составного Header');
    }
    return{containerId:header.id,sharedBackground:plan.sharedBackground,preservedChildren:expected,clearedBackgrounds};
  }
  return{plan,surface,apply,clearBackgrounds};
}
if(typeof module!=='undefined')module.exports={createGlassyNavbarHeader};
