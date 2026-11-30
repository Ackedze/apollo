'use strict';
const categories={'11417:3624':'Alert','9035:11864':'NavBar','11270:808':'NavBar','9544:6958':'Keyboard','9088:1598':'Segmented Control','10241:1733':'TabBar','9085:2135':'Toggle','11135:1460':'Bottom Sheet'};
function searchCategory(family){return categories[family.id]||family.name.replace(/\(n\)\s*/g,'').replace(/\s*🚧/g,'').trim();}
function pickerGroups(catalog,query=''){
 const groups=new Map(),text=query.trim().toLocaleLowerCase();
 for(const family of catalog.targets){
  if(family.structural||catalog.features?.sheetMigration===false&&family.id==='11135:1460')continue;
  const choices=family.id==='10241:1733'?family.variants.filter(v=>v.properties['👻 Scroll']==='False'):family.variants.filter(v=>v.id===(family.defaultId||family.variants[0]?.id));
  for(const variant of choices){
   if(!(searchCategory(family)+' '+family.name+' '+Object.values(variant.properties||{}).join(' ')).toLocaleLowerCase().includes(text))continue;
   const category=searchCategory(family);if(!groups.has(category))groups.set(category,[]);groups.get(category).push({family,variant});
  }
 }
 return Array.from(groups,([name,items])=>({name,items}));
}
function draftVariant(family,draft){return family.variants.find(v=>Object.entries(v.properties||{}).every(([key,value])=>value===(draft[key]??family.definitions[key]?.defaultValue)));}
function initialDraft(family,variant,row){return Object.assign({},variant.properties,row.targetDefaults,row.targetProperties);}
function booleanProperties(family,draft){return Object.fromEntries(Object.entries(draft).filter(([key,value])=>family.definitions[key]?.type==='BOOLEAN'&&typeof value==='boolean'));}
function resultGroups(rows){return [
 {id:'review',title:'Требуют вмешательства',rows:rows.filter(r=>!r.needsIconReplacement&&r.status!=='replaced'&&(r.needsReview||!r.executable))},
 {id:'icons',title:'Требуют замены иконок',description:'После переноса на Liquid Glass в этих компонентах необходимо заменить иконки вручную.',rows:rows.filter(r=>r.needsIconReplacement)},
 {id:'ready',title:'Готовы к замене',rows:rows.filter(r=>!r.needsIconReplacement&&r.status!=='replaced'&&!r.needsReview&&r.executable)},
 {id:'done',title:'Заменены',rows:rows.filter(r=>!r.needsIconReplacement&&r.status==='replaced')}
 ].filter(group=>group.rows.length);}
module.exports={searchCategory,pickerGroups,draftVariant,initialDraft,booleanProperties,resultGroups};
