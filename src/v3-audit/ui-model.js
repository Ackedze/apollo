const {gradientStopKey}=require('./transport');
const final=new Set(['compliant','allowed','not-applicable']);
const titles={changes:'Кастомы',unknown:'Не удалось проверить',deprecated:'Устаревшие',update:'Пора менять',detached:'Детач',local:'Локальные',wrongChannel:'Не тот канал',liquidGlass:'Не на Liquid Glass',wrongChannelTypography:'Не тот канал',glyph26:'Иконки',presets:'Пресеты',technical:'Технические',current:'В каталоге',changesWip:'Все отличия от эталона',customStyles:'Локальные',detachedStyles:'Без токена',deprecatedStyles:'Устаревшие',themization:'База',pageSettings:'Настройки страницы',corporateComponents:'Компоненты'};
const groups=[{id:'styles',title:'Токены',tabs:['deprecatedStyles','detachedStyles','customStyles','wrongChannelTypography'],description:'Стили, цвета и привязки к токенам.'},{id:'components',title:'Компоненты',tabs:['deprecated','update','liquidGlass','detached','local','wrongChannel','changes'],description:'Библиотечные связи, версии и правила компонентов.'},{id:'patterns',title:'Паттерны',tabs:[],description:'Сочетание компонентов и проектировочные паттерны.'}];
const channelLabel=channel=>channel==='MobileWeb'?'Mobile Web':channel;
function classification(diffs){return diffs.some(diff=>diff.assessment?.verdict==='violation')?'violation':diffs.some(diff=>!diff.assessment||diff.assessment.verdict==='unknown')?'unknown':'allowed';}
function location(item){return item.fullPath||item.path||item.name||'Слой';}
function source(item){return item.librarySource||item.libraryName||item.sourceLibrary||item.resource?.library||item.reference?.source||null;}
function row(id,item,status,title,extra={}){return Object.assign({id,item,incomplete:item.status==='incomplete'||item.catalogLifecycle?.status==='unknown'||(item.gaps||[]).length>0,classification:status,title,location:location(item),library:source(item),focusActionId:item.focusActionId||null,actions:item.actions||[]},extra);}
function value(detail){
 if(!detail)return null;
 for(const candidate of [detail.displayName,detail.binding?.name,detail.resource?.name,detail.value]){
  if(typeof candidate==='number')return String(candidate);
  if(typeof candidate==='string'&&candidate.trim())return candidate.trim();
  if(typeof candidate==='boolean')return candidate?'True':'False';
 }
 return detail.value===null?'Нет значения':null;
}
const labels={View:'Вью',Size:'Размер',fill:'Заливка',stroke:'Обводка','text.style':'Типографика','styles.text':'Типографика','text.fontSize':'Размер шрифта','text.lineHeight':'Межстрочный интервал','layout.width':'Ширина','layout.height':'Высота',opacity:'Непрозрачность'};
function comparisons(diff){
 const semantic=diff.assessment?.semanticVariantChanges;
 if(Array.isArray(semantic)&&semantic.length)return semantic.map(change=>({property:labels[change.property]||change.property,before:String(change.expected),after:String(change.actual)}));
 const details=diff.details;if(!details?.reference||!details?.actual)return[];
 const property=labels[details.property]||(details.property?.startsWith('variant.')?details.property.slice(8):details.property)||'Значение';
 const before=value(details.reference),after=value(details.actual);
 if(before!==null||after!==null)return[{property,before:before??'Значение не получено',after:after??'Значение не получено'}];
 return[];
}
function changedRows(items,raw=false,showExpected=true){
 const rows=[];
 for(const item of items){
  const nodes=new Map();
  for(const diff of item.diffs||[]){
   if(diff.visible===false||!raw&&['allowed','expected'].includes(diff.assessment?.verdict))continue;
   const key=diff.nodeId||diff.nodePath||diff.nodeName||item.id;
   if(!nodes.has(key))nodes.set(key,[]);nodes.get(key).push(diff);
  }
  for(const[key,diffs]of nodes){
   const status=raw?'observation':classification(diffs),first=diffs[0];
   const title=raw?'Отличия от библиотечного эталона.':status==='allowed'?'Допустимые настройки.':status==='unknown'?'Часть изменений не удалось проверить.':diffs.find(diff=>diff.assessment?.verdict==='violation')?.assessment.message||'Изменены свойства компонента.';
   rows.push(row((raw?'baseline:':'change:')+item.id+':'+key,item,status,title,{diffs,incomplete:!raw&&diffs.some(diff=>!diff.assessment||diff.assessment.verdict==='unknown'||diff.assessment.status==='incomplete'||(diff.assessment.gaps||[]).length>0),focusActionId:first.focusActionId||item.focusActionId,actions:[]}));
  }
 }
 return rows;
}
function category(id,entries,connected){const issues=id==='changesWip'?[]:entries.filter(entry=>!final.has(entry.classification));return{id,title:titles[id],entries,issues,connected,count:connected?issues.length:null,incomplete:entries.some(entry=>entry.incomplete||entry.classification==='unknown')};}
function customizationItems(views,relevance){
 const items=new Map(),seen=new Map();
 const add=(item,diffs,deduplicate)=>{
  if(!items.has(item.id)){items.set(item.id,Object.assign({},item,{diffs:[]}));seen.set(item.id,new Set());}
  for(const diff of diffs){
   // Rule assessments and typed evidence are part of the finding's identity.
   const key=JSON.stringify(diff);
   if(deduplicate&&seen.get(item.id).has(key))continue;
   seen.get(item.id).add(key);items.get(item.id).diffs.push(diff);
  }
 };
 for(const item of views.changes||[])add(item,item.diffs||[],false);
 for(const item of (relevance.update||[]).concat(relevance.deprecated||[]))add(item,(item.diffs||[]).filter(diff=>diff.assessment?.verdict==='violation'),true);
 return Array.from(items.values());
}
function gradientDetails(item) {
 const stop = item.gradientStop;
 if (!stop) return { key: '', label: null };
 const field = item.reason === 'fill' ? 'Заливка' : 'Обводка';
 const parts = [field + ' ' + (stop.paintIndex + 1), 'градиент'];
 if (stop.stopIndex !== null) {
  const percent = stop.position === null ? '' : ' (' + (stop.position * 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + '%)';
  parts.push('точка ' + (stop.stopIndex + 1) + percent);
 }
 if (stop.textStart !== undefined) parts.push('символы ' + (stop.textStart + 1) + '–' + stop.textEnd);
 return {
  key: ':gradient:' + gradientStopKey(stop),
  label: parts.join(' · '),
 };
}

function buildV3Groups(result,settings={},state={}){
 const views=result?.visibleViews||{},relevance=views.relevance||{},all=Object.values(relevance).flat(),unknown=[];
 const paintKey=(id,field,stop)=>id+'/'+field+(stop?'/'+gradientStopKey(stop):'');
 const fixedPaints=new Set((state.paintFixes||[]).map(fix=>paintKey(fix.nodeId,fix.field,fix.gradientStop)));
 const unfixedPaint=item=>(item.token&&!item.gradientStop)||!fixedPaints.has(paintKey(item.id,item.reason,item.gradientStop));
 const customStyles=(views.customStyles||[]).filter(unfixedPaint);
 const local=Array.from(new Map((views.local||[]).concat(all).filter(item=>!item.reference&&!item.catalogLifecycle?.checks?.some(check=>check.recordKeys.length)&&typeof item.componentKey==='string'&&item.componentKey.trim()&&!(item.comparisonIssues||[]).length&&!(item.gaps||[]).length&&item.status!=='incomplete').map(item=>[item.id,item])).values());
 for(const item of all){
  const reasons=(item.comparisonIssues||[]).slice();
  if(item.relevance==='unknown'||item.catalogLifecycle&&!item.reference)reasons.push(item.reference?'Не удалось подтвердить актуальность компонента.':'Не удалось сопоставить компонент с подключённым каталогом.');
  if(item.catalogLifecycle?.status==='unknown')reasons.push('Статус компонента в реестрах Athena не подтверждён.');
  if(!item.reference&&item.catalogLifecycle?.checks?.some(check=>check.recordKeys.length))reasons.push('Компонент найден в реестре Athena, но эталон для сравнения недоступен.');
  if(item.libraryFreshness?.status==='unknown'&&item.libraryFreshness.reason!=='publication-unconfirmed'){
   reasons.push('Не удалось подтвердить опубликованную версию компонента.');
  }
  if(reasons.length)unknown.push(row('coverage:'+item.id,item,'unknown','Проверка компонента неполная.',{messages:Array.from(new Set(reasons))}));
 }
 const data={
  changes:changedRows(customizationItems(views,relevance),false,settings.showExpectedCustomizations!==false),unknown,
  changesWip:changedRows(views.changesWip||[],true),
  deprecated:(relevance.deprecated||[]).map(item=>row('deprecated:'+item.id,item,'violation','Используется устаревший компонент.')),
  update:(relevance.update||[]).map(item=>row('update:'+item.id,item,'warning',item.updateReasons?.includes('library-update-available')?'Доступна новая версия компонента.':'Компонент устаревает. Пора выбрать замену.')),
  current:(relevance.current||[]).map(item=>row('current:'+item.id,item,'compliant','Компонент найден в библиотечном каталоге.')),
  technical:(relevance.technical||[]).map(item=>row('technical:'+item.id,item,'warning','Проверь применение технического компонента.')),
  presets:(views.presets||[]).map(item=>row('preset:'+item.id,item,'warning','Проверь применение пресета.')),
  detached:(views.detached||[]).map(item=>row('detached:'+item.id,item,'warning',item.componentName?`Компонент ${item.componentName} раздетачен.`:'Компонент раздетачен.')),
  local:local.map(item=>row('local:'+item.id,item,'warning','Компонент вне подключённых каталогов DS.',{incomplete:item.relevance==='unknown'||Boolean(item.catalogLifecycle&&!item.reference)||item.status==='incomplete'||(item.gaps||[]).length>0})),
  liquidGlass:(views.liquidGlass||[]).map(item=>row('liquid-glass:'+item.id,item,item.liquidGlassStatus||'violation',item.liquidGlassStatus==='unknown'?'Не удалось определить состояние Liquid Glass.':'Компонент не переведён на Liquid Glass.',{
    informationMessage:item.liquidGlassPatternId?item.liquidGlassReason||'Паттерн BlurFooter можно перевести на Liquid Glass через навык замены.':item.liquidGlassReason==='variant-property-missing'?'Обнови компонент до актуальной версии и включи Liquid Glass.':item.liquidGlassReason==='variant-property-disabled'?'Включи Liquid Glass в свойствах компонента.':undefined,
   }))
   .concat((result?.liquidGlass?.syncUnknownIds?.length||result?.liquidGlass?.status==='unavailable'||result&&!result.liquidGlass&&settings.pickerLabel==='iOS')?[row('liquid-glass:unavailable',{name:'Проверка Liquid Glass',status:'incomplete'},'unknown',result?.liquidGlass?.syncUnknownIds?.length?'Не удалось подтвердить состояние части компонентов Liquid Glass. Повтори проверку.':'Данные проверки Liquid Glass недоступны.')]:[]),
  glyph26:(views.glyph26||[]).map(item=>row('glyph26:'+item.id,item,item.glyph26Status||'warning',item.glyph26Status==='violation'?'Устаревшая иконка, есть в Glyph-26':'Устаревшая иконка, может не быть в Glyph-26',{
   informationMessage:item.glyph26Status==='violation'?'Устаревшая иконка: можно заменить автоматически, используй навык «Перевести на Glyph-26».':'Устаревшая иконка: при автоматической замене может потребовать вмешательство, используй навык «Перевести на Glyph-26».',
  })),
  wrongChannel:(views.wrongChannel||[]).map(item=>row('channel:'+item.id,item,'violation','Компонент не соответствует выбранной платформе.')),
  wrongChannelTypography:(views.wrongChannelTypography||[]).map(item=>row(
   'typography-channel:'+item.id+':'+item.resource.type+':'+item.resource.key,item,'violation',
   item.resource.type==='token'?'Токен типографики не соответствует выбранному каналу.':'Стиль типографики не соответствует выбранному каналу.',
   {messages:[item.resource.name,`Каналы: ${item.channels.map(channelLabel).join(', ')}. Выбран: ${channelLabel(item.selectedChannel)}.`]})),
  deprecatedStyles:(views.deprecatedStyles||[]).filter(unfixedPaint).map(item=>{
   const point = gradientDetails(item);
   const title = item.token
    ? (item.scheduled ? 'Токен пора менять.' : 'Используется устаревший токен.')
    : (item.scheduled ? 'Стиль пора менять.' : 'Используется устаревший стиль.');
   const messages = [item.styleLabel || 'Название недоступно'];
   if (point.label) messages.push(point.label);
   const id = 'deprecated-style:' + item.id + ':' + item.reason + (item.token ? ':' + item.styleKey : '');
   return row(id + point.key, item, item.scheduled ? 'warning' : 'violation', title, { messages });
  }),
  customStyles:customStyles.filter(item=>item.resource?.type!=='raw-value').map(item=>{
   const point = gradientDetails(item);
   const messages = [item.resource?.name, point.label].filter(Boolean);
   const title = point.label ? 'Токен точки градиента вне подключённой библиотеки.' : 'Стиль или токен вне подключённой библиотеки.';
   return row('style:' + item.id + ':' + item.reason + point.key, item, 'violation', title, { messages });
  }),
  detachedStyles:customStyles.filter(item=>item.resource?.type==='raw-value').map(item=>{
   const point = gradientDetails(item);
   const unconfirmed = point.label && item.status === 'incomplete';
   const title = unconfirmed ? 'Не удалось проверить цвет точки градиента.'
    : point.label ? 'Цвет точки градиента без токена.'
    : item.reason === 'typography' ? 'Типографика без стиля.'
    : item.reason === 'fill' ? 'Заливка без стиля или токена.'
    : item.reason === 'stroke' ? 'Обводка без стиля или токена.' : 'Эффект без стиля.';
   const message = point.label || (item.resource?.name && !/^Raw /.test(item.resource.name) ? item.resource.name : null);
   return row('style:' + item.id + ':' + item.reason + point.key, item, unconfirmed ? 'unknown' : 'violation', title,
    { messages: message ? [message] : [] });
  }),
  themization:(result?.baseChecks||[]).filter(item=>!final.has(item.classification)).map(item=>row('base:'+item.id,item,item.classification,item.message,{displayName:item.id==='font'?'Шрифт страницы':'Темизация страницы',messages:item.status==='incomplete'||(item.gaps||[]).length?['Часть данных не удалось подтвердить. Проверка неполная.']:[]})).concat((views.themization||[]).map(item=>row('theme:'+item.id,item,'violation','Используется компонент со старой темизацией.',{displayName:item.name,messages:item.recommendation?[`${item.name} → ${item.recommendation}`]:[]}))),
 };
 const categories=Object.fromEntries(Object.keys(titles).map(id=>[id,category(id,data[id]||[],!!result)]));
 const mobileIcons=['iOS','Android'].includes(settings.pickerLabel);
 const visible=groups.map(baseGroup=>{
  const group=baseGroup.id==='patterns'&&mobileIcons?{id:'icons',title:'Иконки',tabs:['glyph26'],description:'Устаревшие иконки, которые необходимо заменить\nна Glyph-26'}:baseGroup;
  return Object.assign({},group,{categories:group.tabs.filter(id=>{
   if(id==='liquidGlass')return settings.pickerLabel==='iOS'||['connected','unavailable'].includes(result?.liquidGlass?.status);
   return !(settings.hideCustomizations&&['changes','changesWip'].includes(id));
  }).map(id=>categories[id]),connected:!!result&&group.tabs.length>0});});
 for(const group of visible)group.count=group.connected?group.categories.reduce((total,category)=>total+category.count,0):null;
 const theme=mobileIcons?null:categories.themization;
 const baseCategories=theme?[
  category('pageSettings',theme.entries.filter(row=>row.id.startsWith('base:')),!!result),
  category('corporateComponents',theme.entries.filter(row=>row.id.startsWith('theme:')),!!result),
 ]:[];
 const active=visible.flatMap(group=>group.categories).concat(theme?[theme]:[]),issues=active.flatMap(category=>category.issues),coverage=active.concat(categories.unknown);
 const coverageDetails=coverage.filter(category=>category.incomplete).map(category=>({id:category.id,title:category.id==='unknown'?'Компоненты':category.title,reason:category.id==='unknown'?'Не удалось подтвердить часть компонентов. Причины сохранены в диагностике проверки.':category.id==='detachedStyles'?'Часть точек градиента не удалось проверить. Подробности — в карточках.':'Есть изменения, для которых пока не удалось подтвердить правило. Подробности — в карточках.'}));
 if(mobileIcons&&result&&(!result.glyph26||result.glyph26.status==='incomplete'))coverageDetails.push({id:'glyph26',title:'Иконки',reason:'Часть данных иконок не удалось подтвердить.'});
 if(result?.offlineCoverage?.gaps?.includes('component-index-coverage-partial'))coverageDetails.push({id:'athena-index',title:'Индексы Athena',reason:'Часть подключённых источников не покрыта индексом.'});
 if(result?.offlineCoverage?.gaps?.includes('capture-source-changed'))coverageDetails.push({id:'capture-source',title:'Актуальность макета',reason:'Часть данных могла измениться за время проверки. Найденные замечания доступны.'});
 if(result?.offlineCoverage?.gaps?.includes('capture-session-unavailable'))coverageDetails.push({id:'capture-session',title:'Исправления',reason:'Найденные замечания доступны. Не удалось подготовить исправления.'});
 return{groups:visible,theme,baseCategories,total:result?issues.length:null,stale:!!state.stale,unconfirmed:categories.unknown,incomplete:coverageDetails.length>0,coverageDetails};
}
function nativeMetrics(result,settings){
 const summary=buildV3Groups(result,settings),categories=summary.groups.flatMap(group=>group.categories).concat(summary.theme?[summary.theme]:[],summary.unconfirmed?[summary.unconfirmed]:[]);
 const sourceChanged=result?.offlineCoverage?.gaps?.includes('capture-source-changed');
 return{checks:categories.filter(category=>category.id!=='changesWip').map(category=>({
  id:'v3:'+category.id,status:category.incomplete||sourceChanged?'incomplete':'complete',checked:category.entries.length,
  gaps:Array.from(new Set(category.entries.flatMap(row=>row.item.gaps||[]).concat(sourceChanged?['capture-source-changed']:[]))),
  findings:category.entries.map(row=>({status:row.classification,componentKey:row.item.componentKey||null})),
 }))};
}
module.exports={buildV3Groups,nativeMetrics,comparisons,titles};
