'use strict';
const {createLiquidGlassPatternEvaluator}=require('../shared/liquid-glass-patterns');
const {createGlassurPlanner}=require('./planning');
const {createGlassyMigration}=require('./migration');
const SCHEMA='apollo.glassur.v1';
const OPERATIONS=new Set(['review','scan','choose','replace','focus','selection-decision','reset','open-target']);
const bounded=(work,ms=5000)=>{let timer;return Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Figma не ответила. Повтори проверку.')),ms);})]).finally(()=>clearTimeout(timer));};
function createGlassurBridge({api,post,readRegistry,isBusy=()=>false,canMutate=()=>true,onMutation=()=>{},readReview,onReplaced=()=>{},createMigration=createGlassyMigration}){
 let context=null,revision=-1,active=null,session=null,confirmation=null,serial=0,ownSelection=null,restoring=null,noticeSignature='';
 const rows=new Map(),targets=new Map(),targetKeys=new Set();
 const signature=()=>api.currentPage.id+':'+api.currentPage.selection.map(n=>n.id).sort().join(',');
 let scopePolicy=null,migration=null,catalog=null;
 function emit(event){post({type:'glassur-event',schemaVersion:SCHEMA,revision:active?.revision??revision,requestId:active?.requestId??null,event});}
 function guard(allowChanged=false){
  if(!active||active.revision!==revision||context?.pickerLabel!=='iOS')throw Error('Контекст изменился. Повтори проверку.');
  if(isBusy())throw Error('Дождись завершения другой операции Apollo.');
  if(session&&!allowChanged&&(session.cancelled||confirmation||session.pageId!==api.currentPage.id||session.fileKey!==(api.fileKey||null)||![session.signature,ownSelection].includes(signature())))throw Error('Выделение изменилось. Повтори проверку.');
 }
 function publish(type='scan-result',extra={}){emit(Object.assign({type,rows:Array.from(rows.values()).map(({audit,sourceFamily,...row})=>row)},extra));}
 function eligibleSource(identity){return session.planner.identify(identity);}
 async function identity(node){
  const main=await bounded(node.getMainComponentAsync());guard();let variantProperties;
  try{variantProperties=node.variantProperties;}catch{}
  return {platform:'iOS',nodeType:node.type,name:node.name,mainComponentName:main?(main.parent?.type==='COMPONENT_SET'?main.parent.name:main.name):undefined,
   mainComponentKey:main?.key,componentSetKey:main?.parent?.type==='COMPONENT_SET'?main.parent.key:undefined,variantProperties};
 }
 async function targetNode(key){
  guard();if(!targetKeys.has(key))throw Error('Цель отсутствует в утверждённой карте переноса.');
  let node=targets.get(key);
  if(node){const current=await api.getNodeByIdAsync(node.id);guard();if(current?.type==='COMPONENT'&&!current.removed&&current.key===key)return current;targets.delete(key);migration.clearNodeCaches();}
  node=await bounded(api.importComponentByKeyAsync(key),15000);guard();
  if(!node||node.removed||node.type!=='COMPONENT'||node.key!==key)throw Error('Не удалось загрузить актуальный LG-компонент.');
  targets.set(key,node);return node;
 }

 const applyAudit=(row,audit)=>Object.assign(row,{audit,targetKey:audit.targetKey||null,targetDefaults:audit.targetDefaults||{},manualFields:audit.manualFields||[],manual:audit.manual||{},
  configurable:true,executable:!!audit.targetKey&&!audit.missingFields?.length,needsReview:row.needsReview||!!audit.manualFields?.length||!!audit.needsIconReplacement,
  reason:audit.missingFields?.length?'Укажи: '+(audit.manualFields||[]).filter(f=>!f.resolved).map(f=>f.label).join('; '):'',warnings:audit.warnings||[],needsIconReplacement:!!audit.needsIconReplacement});
 function assertNode(node,allowHidden=false){
  guard();if(!node||node.removed||!['INSTANCE','FRAME'].includes(node.type))throw Error('Компонент удалён. Повтори проверку.');
  let parent=node,inside=false;while(parent&&parent.type!=='PAGE'){if(session.rootIds.includes(parent.id))inside=true;parent=parent.parent;}
  if(parent?.id!==session.pageId||!inside)throw Error('Компонент больше не принадлежит проверенной области.');
  if(!allowHidden)for(let part=node;part&&part.type!=='PAGE';part=part.parent)if(part.visible===false||part.opacity===0)throw Error('Компонент скрыт. Повтори проверку.');
 }
 async function scan(review=null){
  session=null;confirmation=null;ownSelection=null;
  const selected=Array.from(api.currentPage.selection),selectedIds=new Set(selected.map(n=>n.id));
  if(!review&&!selected.length)throw Error('Выдели макет в Figma.');
  const roots=review?review.roots:selected.filter(n=>{for(let p=n.parent;p;p=p.parent)if(selectedIds.has(p.id))return false;return true;});
  session={pageId:api.currentPage.id,fileKey:api.fileKey||null,rootIds:roots.map(n=>n.id),signature:signature(),cancelled:false};confirmation=null;ownSelection=null;rows.clear();emit({type:'scanning'});
  const registry=review?review.registry:await readRegistry(()=>guard());guard();
  if(!registry?.migration?.catalog){
   const reasons={'not-configured':'Карта замены не подключена в Proxy.',missing:'Файл карты замены не найден в Proxy.',invalid:'Карта замены в Proxy повреждена.', 'catalog-mismatch':'Карта замены не соответствует версии библиотеки.',unavailable:'Не удалось прочитать карту замены в Proxy.'};
   throw Error(reasons[registry?.migrationAvailability?.reason]||'Proxy не передала карту Liquid Glass. Обнови тестовую Proxy и повтори проверку.');
  }
  catalog=registry.migration.catalog;scopePolicy=registry.scope;
  if(!scopePolicy)throw Error('Proxy не передала правила Liquid Glass.');
  if(scopePolicy.protectedFiles.includes(api.fileKey))throw Error('Это файл библиотеки. Выбери рабочий макет.');
  targets.clear();targetKeys.clear();for(const family of [...catalog.targets,...catalog.dependencies])for(const variant of family.variants)targetKeys.add(variant.key);
  migration=createMigration(api,catalog,targetNode,require('./recipe-helpers'),{guard:()=>guard()});
  emit({type:'catalog',catalog});session.planner=createGlassurPlanner(registry,catalog);session.patterns=createLiquidGlassPatternEvaluator(api,registry,()=>guard());
  emit({type:'progress',visited:0});
  const queue=review?[]:roots.slice(),seen=new Set();let unreadable=0,lastProgress=0;
  if(review)for(const candidate of review.candidates){const node=await api.getNodeByIdAsync(candidate.id);guard();if(!node||node.removed)continue;assertNode(node,true);queue.push(node);}
  if(review){const depth=node=>{let n=0;for(let p=node.parent;p;p=p.parent)n++;return n;};queue.sort((a,b)=>depth(a)-depth(b));}
  const expected=new Map((review?.candidates||[]).map(item=>[item.id,item.key])),owned=new Set();
  for(let i=0;i<queue.length;i++){
   guard();const node=queue[i];if(seen.has(node.id)||node.removed)continue;seen.add(node.id);
   try{
   if(seen.size>30000)throw Error('Область слишком большая. Выдели несколько экранов и повтори проверку.');
   let shown=true;for(let p=node;p&&p.type!=='PAGE';p=p.parent)if(p.visible===false||p.opacity===0)shown=false;
   if(!shown||['COMPONENT','COMPONENT_SET'].includes(node.type))continue;
   let nested=false;for(let parent=node.parent;parent;parent=parent.parent)if(owned.has(parent.id))nested=true;
   if(nested)continue;
   if(node.type==='FRAME'&&session.patterns.candidate(node)){
    const assessment=await session.patterns.identify(node);guard();
    if(assessment&&assessment.status!=='current'){
     const source=assessment.source,row={id:node.id,pageId:session.pageId,name:node.name,source:{name:node.name,library:source.library,family:source.family},sourceFamily:source,targetKey:assessment.targetKey,targetProperties:{},configurable:false,status:'pending',needsReview:assessment.status==='unknown',executable:false,manualFields:[],reason:assessment.reason||''};
     if(assessment.status==='legacy')try{applyAudit(row,await migration.audit(node,source));}catch(error){guard();row.reason=error.message;}
     rows.set(row.id,row);
    }
   }
   if(node.type==='INSTANCE'){
    let id;try{id=await identity(node);}catch(error){guard();unreadable++;}
    if(id){
     const {assessment,source}=eligibleSource(id);
     if(review&&assessment.status==='legacy'&&expected.get(node.id)&&expected.get(node.id)!==id.mainComponentKey)throw Error('Компоненты изменились после ревью. Повтори проверку в Apollo.');
     if(review&&assessment.status==='unknown'&&!assessment.reason?.startsWith('variant-condition-')&&!targetKeys.has(id.mainComponentKey))throw Error('Не удалось подтвердить компонент из ревью. Повтори проверку в Apollo.');
     if(assessment.status==='legacy'||assessment.reason?.startsWith('variant-condition-')){
      const row={id:node.id,pageId:session.pageId,name:node.name,source:{name:source?.name||node.name,library:source?.library||'Не определена',family:source?.family},sourceFamily:source,
       targetKey:null,targetProperties:{},configurable:false,status:'pending',needsReview:false,executable:false,manualFields:[],reason:source?'Не удалось подготовить перенос.':'Для компонента пока нет однозначного рецепта замены.'};
      if(source&&assessment.status==='legacy')try{applyAudit(row,await migration.audit(node,source));}catch(error){guard();row.reason=error.message;}
      guard();rows.set(row.id,row);owned.add(row.id);
      // A matched container owns its operation; dependent child plans would be invalidated by its swap.
      continue;
     }
    }
   }
   if(!review&&node.children)queue.push(...node.children);
   }finally{if(Date.now()-lastProgress>=100){lastProgress=Date.now();emit({type:'progress',visited:seen.size});await new Promise(resolve=>setTimeout(resolve,0));}}
  }
  for(const row of rows.values())if(row.audit?.state.externalSegmentsId)rows.delete(row.audit.state.externalSegmentsId);
  guard();emit({type:'progress',visited:seen.size});publish('scan-result',{unreadable});
 }
 async function rowNode(id){const row=rows.get(id);if(!row||!(row.status==='pending'||row.status==='failed'&&row.retryable))throw Error('Результат устарел. Повтори проверку.');const node=await api.getNodeByIdAsync(id);assertNode(node);const found=node.type==='FRAME'?{assessment:await session.patterns.identify(node),source:row.sourceFamily}:eligibleSource(await identity(node));
  if(found.assessment?.status!=='legacy'||found.source?.key!==row.sourceFamily?.key||found.source?.family!==row.sourceFamily?.family)throw Error('Исходный компонент изменился. Повтори проверку.');return {row,node};}
 async function refreshTheme(row,node){
  if(!row.audit)return;
  if(migration.captureAppearance&&JSON.stringify(await migration.captureAppearance(node))===JSON.stringify(row.audit.appearance)){guard();return;}
  const current=await migration.audit(node,row.sourceFamily,undefined,row.audit.manual||{});guard();
  if(migration.sameAudit(current,row.audit))return;
  if(migration.canRefreshAppearance?.(row.audit,current)){applyAudit(row,current);emit({type:'notice',message:'Тема изменилась. Параметры замены обновлены.'});}
 }
 async function choose(payload){
  const {row,node}=await rowNode(payload.id);
  if(node.type!=='INSTANCE')throw Error('У паттерна BlurFooter нет сменного библиотечного компонента.');
  const variant=catalog.targets.flatMap(f=>f.variants.map(v=>({variant:v,family:f}))).find(x=>x.variant.key===payload.key);
  if(payload.key&&!variant)throw Error('Выбранный компонент отсутствует в карте переноса.');
  const refinements={};for(const [key,value]of Object.entries(payload.properties||{})){
   if(variant?.family.definitions[key]?.type!=='BOOLEAN'||typeof value!=='boolean')throw Error('Недопустимое свойство цели.');refinements[key]=value;
  }
  if(!row.audit){if(variant){row.targetKey=variant.variant.key;row.targetProperties=refinements;row.needsReview=true;}publish();return;}
  const previous=await migration.audit(node,row.sourceFamily,undefined,row.audit.manual||{});guard();if(!migration.sameAudit(previous,row.audit)){if(!migration.canRefreshAppearance?.(row.audit,previous))throw Error('Содержимое изменилось. Повтори проверку.');applyAudit(row,previous);}
  const manual=Object.assign({},row.audit.manual),fields=new Map(row.manualFields.map(f=>[f.id,f]));
  for(const [id,value]of Object.entries(payload.manual||{})){
   const field=fields.get(id);if(!field||typeof value!=='string'||value.length>20000||field.type==='select'&&!field.options.some(o=>o.value===value))throw Error('Недопустимые настройки переноса.');manual[id]=value;
  }
  if(variant){manual.targetKey=variant.variant.key;if(row.sourceFamily.family==='tabbars')manual.preset=variant.variant.properties['👻 Type'];if(row.sourceFamily.family==='navigation-bars')manual.navType=variant.variant.properties.Type;}
  try{
   const audited=await migration.audit(node,row.sourceFamily,undefined,manual);guard();applyAudit(row,audited);row.targetProperties=refinements;
   if(variant&&row.targetKey!==variant.variant.key){row.targetKey=variant.variant.key;row.executable=false;row.needsReview=true;row.reason='Выбранный вариант не соответствует согласованному правилу переноса';}
  }catch(error){guard();if(variant)row.targetKey=variant.variant.key;row.targetProperties=refinements;row.executable=false;row.needsReview=true;row.reason=error.message;}
  publish();
 }
 async function replace(){
  guard();if(!canMutate())throw Error('Наблюдение за макетом недоступно. Повтори проверку.');
  const candidates=Array.from(rows.values()).filter(r=>(r.status==='pending'&&r.executable||r.status==='failed'&&r.retryable)&&r.targetKey).sort((a,b)=>Number(a.sourceFamily.family==='blur-footers')-Number(b.sourceFamily.family==='blur-footers'));if(!candidates.length)throw Error('Нет готовых замен.');
  emit({type:'replacing'});let replaced=0,failed=0,mutated=false;const errors=[],affected=new Set();
  try{for(const row of candidates){
   guard();let node,undoBoundary=false;
   try{
    ({node}=await rowNode(row.id));
    await refreshTheme(row,node);guard();if(!canMutate())throw Error('Наблюдение за макетом недоступно.');api.commitUndo();undoBoundary=true;
    const result=await migration.execute(node,row.sourceFamily,row.audit,row.targetKey,row.targetProperties);mutated=true;affected.add(row.id);if(result.absorbedSegmentsId)affected.add(result.absorbedSegmentsId);
    row.targetKey=result.targetKey||row.targetKey;row.status='replaced';row.executable=false;row.retryable=false;row.needsIconReplacement=!!result.needsIconReplacement;replaced++;
    if(result.createdNodeIds?.length)for(const next of rows.values())if(next.status==='pending'&&next.audit?.placement.parentId===row.audit.placement.parentId&&next.audit.placement.index>row.audit.placement.index)next.audit.placement.index+=result.createdNodeIds.length;
   }catch(error){
    let rolledBack=false;if(error.mutated){mutated=true;affected.add(row.id);try{api.triggerUndo();rolledBack=true;}catch{}targets.clear();migration.clearNodeCaches();}
    row.status=error.mutated&&!rolledBack?'partial':'failed';row.executable=false;row.retryable=!!node&&!error.mutated;row.needsReview=true;row.reason=error.message;failed++;errors.push(error.message);
    if(error.mutated||session.cancelled||confirmation)break;
   }finally{if(undoBoundary)api.commitUndo();}
  }}finally{if(mutated){onMutation();onReplaced(Array.from(affected));}publish('done',{replaced,failed,errors});}
 }
 function prompt(){if(!session||!Array.from(rows.values()).some(row=>row.status==='pending'&&row.audit))return;confirmation={token:'glassur-selection-'+(++serial),pageId:api.currentPage.id,signature:signature(),session};emit({type:'selection-confirmation',token:confirmation.token});}
 function selectionChanged(){
  const sig=signature();if(sig===noticeSignature)return;noticeSignature=sig;
  if(sig===ownSelection||restoring&&sig===restoring.expected)return;
  serial++;
  if(!session||sig===session.signature&&!confirmation)return;
  if(active&&['review','scan','replace','choose'].includes(active.operation)){session.cancelled=true;emit({type:'stale'});}else prompt();
 }
 async function decide(payload){
  if(!confirmation||payload.token!==confirmation.token)throw Error('Подтверждение устарело.');
  if(confirmation.session!==session||confirmation.pageId!==api.currentPage.id||confirmation.signature!==signature()){prompt();throw Error('Выделение снова изменилось. Выбери действие ещё раз.');}
  if(payload.decision==='switch'){confirmation=null;session=null;rows.clear();return scan();}
  if(payload.decision!=='stay')throw Error('Недопустимое действие.');
  const retained=session,version=serial,originalToken=confirmation.token,page=await bounded(api.getNodeByIdAsync(retained.pageId));guard(true);
  if(!page||page.type!=='PAGE')throw Error('Исходная страница недоступна.');
  const original=page.id+':'+Array.from(page.selection).map(n=>n.id).sort().join(',');restoring={expected:original};
  try{
   if(api.currentPage.id!==page.id)await bounded(api.setCurrentPageAsync(page));guard(true);
   if(serial!==version||signature()!==original||confirmation?.token!==originalToken){prompt();return;}
   const roots=[];for(const id of retained.rootIds){const node=await bounded(api.getNodeByIdAsync(id));guard(true);if(!node||node.removed)throw Error('Исходный макет недоступен.');roots.push(node);}
   if(serial!==version||signature()!==original||confirmation?.token!==originalToken){prompt();return;}
   ownSelection=page.id+':'+roots.map(n=>n.id).sort().join(',');noticeSignature=ownSelection;page.selection=roots;retained.signature=ownSelection;retained.cancelled=false;confirmation=null;emit({type:'selection-restored'});
  }finally{restoring=null;}
 }
 async function run(message){
  guard(message.operation==='selection-decision'||message.operation==='reset'||message.operation==='scan'||message.operation==='review');
  const payload=message.payload;
  if(message.operation==='review'){
   if(!readReview||typeof payload.runId!=='string'||!/^[a-zA-Z0-9:_-]{1,160}$/.test(payload.runId))throw Error('Результат ревью недоступен. Повтори проверку в Apollo.');
   const review=await readReview(payload.runId,context.pickerLabel);guard(true);return scan(review);
  }
  if(message.operation==='scan')return scan();
  if(message.operation==='reset'){session=null;rows.clear();confirmation=null;emit({type:'reset'});return;}
  if(message.operation==='selection-decision')return decide(payload);
  if(!session)throw Error('Сначала проверь макет.');
  if(message.operation==='replace')return replace();
  if(message.operation==='choose')return choose(payload);
  if(message.operation==='focus'){const row=rows.get(payload.id);if(!row)throw Error('Объект не найден.');const node=await api.getNodeByIdAsync(row.id);assertNode(node);ownSelection=session.pageId+':'+node.id;noticeSignature=ownSelection;api.currentPage.selection=[node];api.viewport.scrollAndZoomIntoView([node]);return;}
  if(message.operation==='open-target'){const family=catalog?.targets.find(f=>f.variants.some(v=>v.key===payload.key));const variant=family?.variants.find(v=>v.key===payload.key);if(!family?.fileKey||!variant?.id||!/^\d+:\d+$/.test(variant.id))throw Error('Ссылка компонента недоступна.');api.openExternal('https://www.figma.com/design/'+family.fileKey+'?node-id='+encodeURIComponent(variant.id));}
 }
 function accept(message){
  if(message?.type==='glassur-context'){
   if(message.schemaVersion!==SCHEMA||!Number.isSafeInteger(message.revision)||message.revision<=revision||!message.context||!['iOS','Android','Desktop','MobileWeb'].includes(message.context.pickerLabel)||!['b2b','b2c','site','invest'].includes(message.context.channelId))return true;
   revision=message.revision;context=message.context;if(session)session.cancelled=true;session=null;confirmation=null;rows.clear();return true;
  }
  if(message?.type!=='glassur-request')return false;
  const reply=error=>post({type:'glassur-result',schemaVersion:SCHEMA,requestId:message.requestId,revision:message.revision,error:error||null});
  if(message.schemaVersion!==SCHEMA||!/^glassur-[a-zA-Z0-9-]{1,100}$/.test(message.requestId||'')||!OPERATIONS.has(message.operation)||!message.payload||typeof message.payload!=='object'||Array.isArray(message.payload)){reply('Недопустимый запрос навыка.');return true;}
  if(message.revision!==revision||active||isBusy()){reply('Контекст изменился или Apollo занят. Повтори действие.');return true;}
  active=message;
  void run(message).then(()=>{active=null;reply();}).catch(error=>{
   const text=/^AUDIT_/.test(error.message)?'Не удалось загрузить общие правила Liquid Glass. Проверь тестовую Proxy и перезапусти Apollo.':error.message;
   emit({type:'error',operation:message.operation,message:text});active=null;reply(text);
  });
  return true;
 }
 return {accept,busy:()=>!!active,selectionChanged,invalidate:()=>{if(session)session.cancelled=true;emit({type:'stale'});}};
}
module.exports={createGlassurBridge,SCHEMA};
