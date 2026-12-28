'use strict';
const p=require('./transport'),{nativeMetrics,directCorporateAction}=require('./ui-model');
const {readEditorialRunDetails,editorialAttemptSnapshot,safeTrace,readFrameTextScopes}=require('../skills/shared/editorial-diagnostics');
const {VERSION:NATIVE_READ,HEADER:NATIVE_READ_HEADER,nativeReadRequest,nativeReadResponse}=require('../skills/shared/editorial-native-read');
const codexRunsPath='/v1/analyze/codex/runs';
const {textReplacements,textReviewGroups,groupedTextFindings,normalizeUnverifiedTexts,confirmedTextReplacements}=require('./text-review-model');
const {createRunTrace,readTrace,MAX_SESSIONS}=require('./run-trace');
const {readCaptureFailure,readImageDiagnostic,readTextReadDiagnostic}=require('./capture-failure');
const compactIndexPath='/v1/audit-data/compact-index';
const {delivery,readDataBytes}=require('./static-data');
const legacyComponentsPath='/v1/audit-data/legacy-components';
const maxRegistryBytes=1024*1024;
const missingRegistry=new Set(['AUDIT_LEGACY_COMPONENTS_NOT_CONFIGURED','AUDIT_DATA_PACKAGE_MISSING','AUDIT_ATHENA_INDEX_MISSING']);
const maxIndexBytes=32*1024*1024;
const proxyJsonLimit=30*1024*1024; // Existing Proxy JSON request limit.
const nativeReadResultLimit=24*1024*1024; // Proxy limit for the results array.
const messages={AUDIT_SELECTION_REQUIRED:'Выбери экран или модалку и запусти проверку.',UX_WRITER_SKILL_UNAVAILABLE:'Обнови данные Proxy до версии с UX-writer.',UX_WRITER_CHECKER_UNAVAILABLE:'Proxy не смог запустить проверку типографики. Проверь установку Proxy.',UX_WRITER_DATA_CHANGED:'Данные UX-writer изменились. Повтори проверку.',UX_WRITER_RESPONSE_INVALID:'Ответ UX-writer не удалось привязать к слоям. Повтори проверку.',AUDIT_DATA_CHANGED_RELOAD_REQUIRED:'Данные Proxy изменились. Закрой и заново открой Apollo.',AUDIT_SOURCE_CHANGED:'Макет изменился. Повтори проверку.',AUDIT_SCOPE_UNAVAILABLE:'Проверенная область недоступна. Выбери область и повтори проверку.',AUDIT_SHARED_SCOPE_EXCLUDED:'Вся выделенная область относится к шареду. Чтобы проверить её, выключи «Пропускать шаред».',AUDIT_DATA_PACKAGE_MISSING:'В Proxy нет пакета данных V3. Обнови данные Proxy.',AUDIT_DATA_READ_TIMEOUT:'Загрузка данных остановилась. Проверь подключение и повтори запуск.',AUDIT_OBSERVER_UNAVAILABLE:'Нельзя подтвердить актуальность макета. Повтори проверку перед исправлением.',AUDIT_BUSY:'Дождись завершения текущего действия.',AUDIT_ACTION_SOURCE_CHANGED:'Свойства слоя изменились. Повтори проверку перед исправлением.',AUDIT_CANCELLED:'Проверка остановлена.',AUDIT_ACTION_FAILED:'Исправление не завершено. Проверь повторный результат.',AUDIT_FAILED:'Не удалось завершить проверку.',AUDIT_SESSION_UNAVAILABLE:'Результат больше не доступен. Повтори проверку.'};
messages.AUDIT_CORE_HELPERS_SCOPE_EXCLUDED='В выделении нет слоёв для проверки. Apollo пропускает Web :: Core Helpers. Выбери другой экран.';
const componentSwapErrors={
 AUDIT_COMPONENT_SWAP_RESTORED:'Замена отменена. Исходный компонент восстановлен.',
 AUDIT_COMPONENT_SWAP_NOT_APPLIED:'Figma отклонила замену компонента.',
 AUDIT_COMPONENT_SWAP_UNVERIFIED:'Не удалось подтвердить восстановление компонента. Проверь слой в Figma.',
 AUDIT_COMPONENT_SWAP_UNSUPPORTED:'Для части настроек компонента нет подтверждённой замены в Core.',
};
const componentSwapMessage=code=>Object.prototype.hasOwnProperty.call(componentSwapErrors,code)?componentSwapErrors[code]:'';
const uncertain=new Set(['node-unreadable','notification-unavailable','outside-observation','unobserved-property','identity-unconfirmed','identity-unavailable','topology-notification']);
function sourceChange(value){if(!value||typeof value.reason!=='string'||!/^[-a-z]{1,80}$/.test(value.reason))return null;return{reason:value.reason,stage:['capture','operation','retained'].includes(value.stage)?value.stage:null,nodeId:typeof value.nodeId==='string'?value.nodeId.slice(0,200):null,fields:Array.isArray(value.fields)?value.fields.filter(field=>typeof field==='string').slice(0,32).map(field=>field.slice(0,80)):[]};}
const sourceReasons=new Set([...uncertain,'notification-overflow','observed-facts-changed','main-component-changed','page-changed','context-invalidated']);
const textSourceFields=new Set(['id','type','name','removed','parent','visible','opacity','width','height','children','childNames','characters',
 'autoRename','componentPropertyReferences','componentProperties','key','variantProperties','mainComponent','absoluteTransform','absoluteBoundingBox']);
function diagnosticSourceChange(value){
 if(!sourceReasons.has(value?.reason))return undefined;
 return {reason:value.reason,stage:value.stage??undefined,fields:Array.from(new Set(value.fields.filter(field=>textSourceFields.has(field))))};
}
const relayCodes=new Set(['AUDIT_DATA_UNAVAILABLE','AUDIT_DATA_READ_TIMEOUT','AUDIT_DATA_INVALID','AUDIT_DATA_PACKAGE_MISSING',
 'AUDIT_DATA_PACKAGE_CHANGED','AUDIT_DATA_CHANGED_RELOAD_REQUIRED','AUDIT_DATA_ASSET_MISMATCH','AUDIT_DATA_ASSET_UNDECLARED',
 'AUDIT_DATA_REQUEST_INVALID','AUDIT_DATA_PATH_INVALID','AUDIT_DATA_CLOSURE_INCOMPLETE','AUDIT_DATA_SOURCE_CHANGED',
 'AUDIT_DATA_SOURCE_COLLISION','AUDIT_DATA_SOURCE_COMMIT_INVALID','AUDIT_DATA_SOURCE_PATH_INVALID',
 'AUDIT_DATA_URL_AMBIGUOUS','AUDIT_DATA_URL_UNDECLARED','CODE_UPDATE_IN_PROGRESS']);
const findingCategories=new Set(['типографика','гигиена макета','редполитика','глоссарий','орфография','пунктуация','грамматика','паттерны']);
const findingSources=new Set(['scripts/check.py','scripts/glossary.csv','references/checker-rules.json','references/glossary.json',
 'SKILL.md','references/rules.md','references/guide.md','references/deterministic.md','references/layer-roles.md']);
function findingSummary(validation,nodes){
 const priorities={info:0,error:0,warning:0};
 const categories={},sources={};
 for(const finding of validation.findings.concat(Array.isArray(validation.screenFindings)?validation.screenFindings:[])){
  if(typeof finding?.priority!=='string'||!Object.hasOwn(priorities,finding.priority))continue;
  priorities[finding.priority]++;
  const tags=typeof finding.category==='string'?finding.category.toLowerCase().split(/\s*[;·]\s*/).map(tag=>tag.trim()==='паттерн'?'паттерны':tag.trim()):[];
  const knownTags=new Set(tags.filter(tag=>findingCategories.has(tag)));
  if(!knownTags.size)knownTags.add('прочее');
  for(const tag of knownTags)(categories[tag]??={info:0,error:0,warning:0})[finding.priority]++;
  const paths=Array.isArray(finding.sources)?finding.sources.map(source=>source?.path):[];
  for(const path of new Set(paths.filter(path=>findingSources.has(path))))(sources[path]??={info:0,error:0,warning:0})[finding.priority]++;
 }
 return Object.assign(priorities,{unverified:new Set((validation.unverifiedTexts??[]).filter(row=>nodes.has(row.nodeId)).map(row=>row.nodeId)).size,
  categories,sources});
}
const indexMessages={
 CODE_UPDATE_IN_PROGRESS:'Apollo Proxy обновляется. Повтори проверку после обновления.',
 AUDIT_DATA_UNAVAILABLE:'Не удалось получить данные проверки от Proxy. Повтори проверку.',
 OPENROUTER_CREDITS_REQUIRED:'OpenRouter отклонил запрос: недостаточно средств или исчерпан лимит API-ключа. Проверь в OpenRouter баланс и лимит ключа, подключённого в Apollo Proxy, затем повтори анализ.',
 AUDIT_TEXT_DIFF_TOO_COMPLEX:'Не удалось безопасно сохранить оформление текста. Внеси эту замену вручную.',
 AUDIT_TEXT_UNCONFIRMED:'Не удалось подтвердить замену текста. Проверь слой и повтори проверку.',
 AUDIT_TEXT_VALUE_INVALID:'Предложение содержит недопустимые символы. Исправь текст перед заменой.',
 AUDIT_TEXT_FONT_UNAVAILABLE:'Не удалось загрузить шрифты слоя. Проверь доступ к шрифтам и повтори замену.',
 AUDIT_ACTION_UNCONFIRMED:'Не удалось подтвердить привязку токена. Проверь слой и повтори проверку.',
 AUDIT_ATHENA_INDEX_UNAVAILABLE:'Не удалось загрузить индексы Athena. Проверь подключение и повтори проверку.',
 AUDIT_ATHENA_INDEX_INVALID:'Данные Athena не прошли проверку. Обнови пакет данных Proxy или повтори проверку позже.',
};
const readable=(code,cause)=>code==='EDITORIAL_NATIVE_READ_STALE'?'Макет изменился во время получения снимка. Повтори проверку.':code==='AUDIT_SOURCE_CHANGED'&&uncertain.has(cause?.reason)?'Не удалось подтвердить актуальность области. Повтори проверку.':code==='AUDIT_SOURCE_CHANGED'&&cause?.reason==='context-invalidated'?'Контекст проверки изменился. Запусти проверку заново.':indexMessages[code]||messages[code]||componentSwapMessage(code)||(/^AUDIT_DATA_|^AUDIT_PACKAGE_|^AUDIT_TOKEN_/.test(code||'')?'Не удалось проверить пакет данных V3. Обнови код и данные Proxy, затем повтори запуск.':'Действие не завершено. Повтори проверку.');
const inputKeyHeader='X-Apollo-Input-Key';
function createInputKey(){
 try{return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');}
 catch{return null;}
}
function downloadJson(name,content){
 const url=URL.createObjectURL(new Blob([content],{type:'application/json'})),link=document.createElement('a');
 link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),0);
}
function textRequestBody(report,images){
 const body=JSON.stringify({report});
 if(!images.length)return body;
 let remaining=proxyJsonLimit-new Blob([body]).size-',"overlayScreens":[]'.length;
 const included=[];
 for(const image of images){
  const bytes=new Blob([JSON.stringify(image)]).size+(included.length?1:0);
  if(bytes<=remaining){included.push(image);remaining-=bytes;}
 }
 return included.length?JSON.stringify({report:Object.assign({},report,{facts:Object.assign({},report.facts,{overlayScreens:included})})}):body;
}
function createV3UiClient({send,request=(...args)=>fetch(...args),endpoint='http://localhost:3001',onChange=()=>{},onResourceProgress=()=>{},statistics=null,telemetry=null,onStart=()=>{},pollDelay=700,readNativeReadVersion=()=>null,readNativeReadKinds=()=>[],hashText=null,bundledAudit=null}){
 let sequence=0,closed=false,active=null,operation=null,corporateBatch=null;
 let glyph26History=null,liquidGlassHistory=null;
 const telemetryRuns=new Map();
 let acceptedReviewProof=null;
 const telemetryOutcome=require('../product-statistics/findings');
 let agentInputAccess=null;
 const listeners=new Set(),reads=new Map(),operations=new Map();
 const traces={components:[],texts:[]},droppedTraces={components:0,texts:0};
 function traceEntry(kind,requestId,runId){
  const history=traces[kind];if(!history)return null;let entry=history.find(v=>v.requestId===requestId&&v.runId===runId);
  if(!entry){
   entry={requestId,runId,ui:null,native:null};
   if(history.length===MAX_SESSIONS){
    const acceptedRunId=kind==='components'?state.runId:state.texts.runId;
    // The automatic recheck must not evict the native reason for a failed replacement.
    const latestSwapFailure=history.slice().reverse().find(session=>session.native?.events.some(event=>event.event==='component-swap-failed'));
    const olderOperation=history.findIndex(session=>session!==latestSwapFailure&&session.requestId!==session.runId);
    const evict=olderOperation>=0?olderOperation:history.findIndex(session=>session!==latestSwapFailure&&session.requestId!==acceptedRunId);
    history.splice(evict,1);
    droppedTraces[kind]++;
   }
   history.push(entry);
  }
  return entry;
 }
 const kindForRun=runId=>active?.requestId===runId?active.kind:state.runId===runId?'components':state.texts.runId===runId?'texts':null;
 function uiTrace(requestId,runId,kind){const trace=createRunTrace({requestId,runId,kind,side:'ui'});const entry=traceEntry(kind,requestId,runId);if(entry)entry.ui=trace;return trace;}
 let pluginBuildId=null;
 function nativeTrace(message,kind,requestId,runId){
  const trace=readTrace(message.trace);
  if(trace?.side==='native'&&trace.kind===kind&&trace.requestId===requestId&&trace.runId===runId){
   const entry=traceEntry(kind,requestId,runId);if(entry)entry.native=trace;if(trace.pluginBuildId)pluginBuildId=trace.pluginBuildId;
   const owner=kind==='texts'?(active?.requestId===runId?active:state.attempts.texts?.requestId===runId?state.attempts.texts:null):null;
   if(owner){
    const rows=(owner.imageDiagnostics||[]).slice();
    for(const event of trace.events.filter(row=>row.event==='screen-image-unavailable')){
     const image=readImageDiagnostic(event);
     if(image&&!rows.some(row=>JSON.stringify(row)===JSON.stringify(image)))rows.push(image);
    }
    if(rows.length){if(rows.length>64)owner.imageDiagnosticsTruncated=true;owner.imageDiagnostics=rows.slice(-64);}
   }
  }
 }
 function relayTrace(ownerId){for(const kind of ['components','texts']){const entry=traces[kind].find(v=>v.requestId===ownerId);if(entry?.ui)return entry.ui;}return null;}
 let state={result:null,runId:null,stale:false,paintFixes:[],texts:{result:null,capture:null,runId:null,stale:false},agentInput:{available:false,loading:false,error:''},attempts:{components:null,texts:null},busy:false,stopping:false,kind:null,progress:'',error:'',notice:'',sourceChange:null,operation:{busy:false,status:'idle',message:''}};
 const emit=patch=>{
  if(closed)return;
  if(corporateBatch&&patch.operation)patch.operation=Object.assign({},patch.operation,{busy:true});
  state=Object.assign({},state,patch);onChange(state);for(const listener of listeners)listener();
 };
 const id=prefix=>prefix+'-'+(++sequence);
 async function json(path,options,relayOperation){
  let phase='fetch',httpStatus;
  try{
   const response=await (telemetry?telemetry.request(active?.telemetry,endpoint+path,options):request(endpoint+path,options));
   if(Number.isInteger(response.status)&&response.status>=100&&response.status<=599)httpStatus=response.status;
   phase=response.ok?'decode':'http';
   const value=await response.json();
   if(!response.ok||value?.success===false||value?.error){
    phase='http';
    throw Error(relayOperation&&value?.code==='CODE_UPDATE_IN_PROGRESS'?'CODE_UPDATE_IN_PROGRESS':value?.error||'AUDIT_DATA_UNAVAILABLE');
   }
   return value;
  }catch(error){
   if(!relayOperation)throw error;
   const code=phase==='http'&&relayCodes.has(error?.message)?error.message:'AUDIT_DATA_UNAVAILABLE';
   throw Object.assign(Error(code),{dataReadFailure:{operation:relayOperation,phase,httpStatus,code}});
  }
 }
 // The separate Glassur profile still reads the same pinned pair from Storage.
 function publicAuditFile(name,signal){
  if(bundledAudit)return new Response(bundledAudit[name]());
  return request(delivery.files[name].url,{signal,credentials:'omit',cache:'no-cache',redirect:'error'});
 }
 async function loadCompactIndex(signal,onProgress){
  const local=new AbortController(),abortLocal=()=>local.abort();
  signal.addEventListener('abort',abortLocal,{once:true});
  if(signal.aborted)abortLocal();
  try{
   let response,source='proxy';
   const timer=setTimeout(abortLocal,3000);
   try{response=await request(endpoint+compactIndexPath,{signal:local.signal,cache:'no-store',redirect:'error'});}
   catch(error){if(signal.aborted)throw error;}
   finally{clearTimeout(timer);}
   if(!response||response.status===404)source='repository';
   else if(!response.ok){
    const failure=[409,503].includes(response.status)?await response.json().catch(()=>null):null;
    if(failure?.error==='AUDIT_ATHENA_INDEX_MISSING')source='repository';
    else if(failure?.error==='AUDIT_ATHENA_INDEX_INVALID'||failure?.error==='AUDIT_DATA_ASSET_MISMATCH')throw Error('AUDIT_ATHENA_INDEX_INVALID');
    else throw Error('AUDIT_ATHENA_INDEX_UNAVAILABLE');
   }
   if(source==='repository'){
    if(signal.aborted)throw Error('AUDIT_CANCELLED');
    onProgress(bundledAudit?'Распаковываем индексы':'Качаем индексы');
    try{response=await publicAuditFile('athena-audit.json',signal);}
    catch{throw Error('AUDIT_ATHENA_INDEX_UNAVAILABLE');}
   }
   if(!response.ok)throw Error('AUDIT_ATHENA_INDEX_UNAVAILABLE');
   if(source==='proxy')onProgress('Читаем индексы Athena из Proxy…');
   const bytes=await readDataBytes(response,signal,maxIndexBytes,'AUDIT_ATHENA_INDEX_INVALID',size=>onProgress('Загружаю athena-audit.json — '+(size/1048576).toFixed(1)+' МБ',size),source==='repository');
   let text;
   try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
   catch{throw Error('AUDIT_ATHENA_INDEX_INVALID');}
   return {source,text};
  }finally{signal.removeEventListener('abort',abortLocal);}
 }
 let legacyProxyValue=null,publicRegistrySnapshot=null;
 async function loadLegacyComponents(dataId,signal,forMigration,preload=false){
  if(preload&&!forMigration){legacyProxyValue=null;publicRegistrySnapshot=null;onResourceProgress('liquid-glass-registry.json');}
  let response;
  if(!legacyProxyValue&&!publicRegistrySnapshot){
  try{
   response=await request(endpoint+legacyComponentsPath,{signal:AbortSignal.any([signal,AbortSignal.timeout(3000)]),
    cache:'no-store',redirect:'error'});
  }catch(error){if(signal.aborted)throw error;}
  }
  if(response?.ok||legacyProxyValue){
   const value=legacyProxyValue||await response.json();
   if(preload)legacyProxyValue=value;
   if(value?.error||value?.success===false)throw Error(value.error||'AUDIT_DATA_UNAVAILABLE');
   const oldRegistry=value?.schemaVersion==='apollo.legacy-components.v1'&&Array.isArray(value.families)&&value.migration===undefined&&
    (value.migrationAvailability===undefined||['not-configured','missing'].includes(value.migrationAvailability?.reason));
   if(!forMigration||!oldRegistry)return value;
   response=null;
  }
  if(response&&![404,502,504].includes(response.status)){
   const failure=await response.json().catch(()=>null);
   if(!missingRegistry.has(failure?.error))throw Error(failure?.error||'AUDIT_DATA_UNAVAILABLE');
  }
  if(signal.aborted)throw Error('AUDIT_CANCELLED');
  if(!forMigration&&dataId===null)throw Error('AUDIT_LIQUID_GLASS_MIGRATION_UNAVAILABLE');
  let snapshot=publicRegistrySnapshot;
  if(!snapshot){
   onResourceProgress('liquid-glass-registry.json');
   response=await publicAuditFile('liquid-glass-registry.json',signal);
   if(!response.ok)throw Error('AUDIT_LIQUID_GLASS_PAGES_UNAVAILABLE');
   const bytes=await readDataBytes(response,signal,maxRegistryBytes,'AUDIT_LIQUID_GLASS_DATA_INVALID',()=>{},true);
   try{snapshot=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
   catch{throw Error('AUDIT_LIQUID_GLASS_DATA_INVALID');}
  }
  if(snapshot?.schemaVersion!=='apollo.liquid-glass-pages.v1'||!snapshot.registries||
   typeof snapshot.registries!=='object'||Array.isArray(snapshot.registries))throw Error('AUDIT_LIQUID_GLASS_DATA_INVALID');
  const indexId=forMigration?snapshot.migrationIndexDataId:dataId;
  if(forMigration&&!p.hash(indexId))throw Error('AUDIT_LIQUID_GLASS_MIGRATION_UNAVAILABLE');
  const registry=snapshot.registries[indexId];
  if(forMigration){
   if(!registry?.migration?.catalog)throw Error('AUDIT_LIQUID_GLASS_MIGRATION_UNAVAILABLE');
   if(registry.sourceIndexDataId!==indexId)throw Error('AUDIT_LIQUID_GLASS_DATA_INVALID');
  }else if(!registry)throw Error('AUDIT_LIQUID_GLASS_INDEX_NOT_PUBLISHED');
  if(preload)publicRegistrySnapshot=snapshot;
  return Object.assign({},registry,{policySource:'repository'});
 }
 function cancelOperations(runId,code){for(const[requestId,task]of operations)if(task.runId===runId){task.trace.add('operation-cancelled',{code},true);operations.delete(requestId);send({type:'v3-audit-cancel',schemaVersion:p.BRIDGE,requestId});task.reject(Error(code));}}
 function current(work){if(closed||active!==work||work.cancelled||work.stale)throw Error(work.stale?'AUDIT_SOURCE_CHANGED':'AUDIT_CANCELLED');}
 function nativeReadSummary(work,terminalOutcome){
  if(work?.nativeReadSummary)return work.nativeReadSummary;
  if(!work||work.kind!=='texts'||!Array.isArray(work.nativeReads))return null;
  const frameTextScopes=readFrameTextScopes(work.capture?.frameTextScopes);
  return {runId:work.requestId,discoveryDurationMs:work.discoveryDurationMs??null,...(frameTextScopes.length?{frameTextScopes}:{}),reads:work.nativeReads.map(read=>({
   kind:read.kind,scopeNodeId:read.scopeNodeId,
   durationMs:read.outcome==='running'?Math.max(0,Date.now()-read.startedAt):read.durationMs,
   outcome:read.outcome==='running'&&terminalOutcome?terminalOutcome:read.outcome,
   ...(read.collectionDurationMs!==undefined?{collectionDurationMs:read.collectionDurationMs}:{}),
   ...(read.nativeRoundTripOverheadMs!==undefined?{nativeRoundTripOverheadMs:read.nativeRoundTripOverheadMs}:{}),
   ...(read.submitDurationMs!==undefined?{submitDurationMs:read.submitDurationMs}:{}),
   ...(read.details?{details:read.details}:{}),
   ...(read.failureCode?{failureCode:read.failureCode}:{}),
  }))};
 }
 function begin(requestId,kind,settings,recheck=false,sourceRunId=null){
  settings=JSON.parse(JSON.stringify(settings));
  const work={requestId,kind,settings,cancelled:false,stale:false,phase:'capture',abort:new AbortController(),trace:uiTrace(requestId,requestId,kind)};active=work;work.trace.add(recheck?'recheck-start':'run-start',{stage:work.phase});
  if(kind==='texts')work.nativeReads=[];
  if(recheck&&corporateBatch)work.settled=new Promise(resolve=>{work.settle=resolve;});
  if(kind==='components')statistics?.start(requestId,'native-document',settings.pickerLabel,recheck?'recheck':'check',sourceRunId);
  try{work.telemetry=telemetry?.begin(kind==='texts'?'ux-writer-v2':'design-check',recheck?'recheck':'check',{parentId:telemetryRuns.get(sourceRunId)||null,platform:settings.pickerLabel||null});if(work.telemetry){telemetryRuns.set(requestId,work.telemetry.id);if(telemetryRuns.size>100)telemetryRuns.delete(telemetryRuns.keys().next().value);}}catch(_){}
  onStart(requestId,recheck);
  if(kind==='texts'){agentInputAccess=null;state=Object.assign({},state,{agentInput:{available:false,loading:false,error:''}});}
  emit({stale:kind==='components'&&state.runId?true:state.stale,texts:kind==='texts'?Object.assign({},state.texts,{stale:!!state.texts.runId}):state.texts,busy:true,stopping:false,kind,progress:recheck?'Перепроверяем область…':'Подключаем данные проверки…',error:'',notice:'',sourceChange:null,operation:recheck?{busy:true,status:'refreshing',message:'Перепроверяем область…'}:{busy:false,status:'idle',message:''}});return work;
 }
 function finish(work,error=null,cancelled=false){
  if(active!==work)return;
  if(work.phase==='capture'&&error?.message==='AUDIT_DATA_UNAVAILABLE'&&work.dataReadFailure?.code==='CODE_UPDATE_IN_PROGRESS')error=Error('CODE_UPDATE_IN_PROGRESS');
  try{const outcome=work.telemetryResult?(work.kind==='texts'?telemetryOutcome.textOutcome(work.telemetryResult):telemetryOutcome.designOutcome(work.telemetryResult,work.settings)):null;work.telemetry?.finish(cancelled?'cancelled':error?'failed':outcome?.status||'completed',outcome?.metrics||{error_code:/^[A-Z0-9_:-]{1,180}$/.test(error?.message||'')?error.message:null},outcome?.findings||[],work.telemetryResult?.skillVersion || work.skillVersion || null);}catch(_){}
  work.trace.add('run-terminal',{stage:work.phase,code:error?.message,outcome:cancelled?'cancelled':error?'error':'success'},!!error||cancelled);
  if(work.kind==='components'&&(error||cancelled))statistics?.finish(work.requestId,'native-document',null,cancelled?'cancelled':'failed');
  const approvalRequired=work.kind==='texts'&&error?.message==='OPENROUTER_APPROVAL_REQUIRED';
  const modelFailed=!!error&&!cancelled&&!approvalRequired&&work.modelFailed===true;
  const attempt={requestId:work.requestId,kind:work.kind,settings:work.settings,phase:work.phase,cancelled,error:error?.message||null,modelFailed,capture:work.capture||null,skillVersion:work.skillVersion,releaseId:work.releaseId,editorialDiagnostics:work.editorialDiagnostics,editorialCheck:work.editorialCheck};
  attempt.status=cancelled?'cancelled':error?'failed':'completed';
  attempt.dataReadFailure=work.dataReadFailure;
  attempt.captureFailure=work.captureFailure;
  attempt.imageDiagnostics=work.imageDiagnostics;attempt.imageDiagnosticsTruncated=work.imageDiagnosticsTruncated;
  attempt.sourceChange=work.sourceChange??sourceChange(error?.reply?.sourceChange);
  attempt.findingSummary=work.findingSummary;
  if(work.kind==='texts'){attempt.validation=work.validation;attempt.partialValidation=work.partialValidation;}
  if(work.kind==='texts')attempt.nativeReadSummary=nativeReadSummary(work,cancelled?'cancelled':work.stale||error?.message==='AUDIT_SOURCE_CHANGED'?'stale':error?'error':undefined);
  const cause=attempt.sourceChange??state.sourceChange;
  const errorMessage=approvalRequired?'Отправка в OpenRouter не подтверждена.':error?.message==='OPENROUTER_CREDITS_REQUIRED'?readable(error.message,cause):modelFailed?'Модель не справилась с анализом. '+(messages[error.message]?readable(error.message,cause):'Повтори анализ.'):error?readable(error.message,cause):'';
  const actionError=!cancelled&&!error?work.actionError||'':'';
  active=null;emit({attempts:Object.assign({},state.attempts,{[work.kind]:attempt}),busy:false,stopping:false,progress:'',error:cancelled?'':errorMessage,notice:cancelled?(work.phase==='model'?'Ожидание остановлено. Проверка текстов на сервере может продолжаться.':'Проверка остановлена. Предыдущий результат сохранён.'):'',operation:{busy:false,status:cancelled?'cancelled':error||actionError?'error':'success',message:actionError}});
  work.settle?.();
 }
 async function serve(message){
  if(!p.dataRequest(message)||reads.has(message.requestId))return;
  const abort=new AbortController(),task={abort,ownerRequestId:message.ownerRequestId},trace=relayTrace(message.ownerRequestId);reads.set(message.requestId,task);
  trace?.add('data-relay-start',{dataRequestId:message.requestId,resource:message.operation,dataId:message.dataId,assetId:message.fileId});
  try{const path=message.operation==='manifest'?'/v1/audit-data/manifest':`/v1/audit-data/${message.dataId}/assets/${message.fileId}`;
   const result=message.operation==='sha256'?await hashCanonicalText(message.text,abort.signal):message.operation==='compact-index'?await loadCompactIndex(abort.signal,(progress,receivedBytes)=>{
    const work=active;
    if(closed||reads.get(message.requestId)!==task)return;
    if(message.ownerRequestId==='athena-preload')onResourceProgress(receivedBytes===undefined?'athena-audit.json':'athena-audit.json — '+(receivedBytes/1048576).toFixed(1)+' МБ');
    if(receivedBytes!==undefined)send({type:'v3-audit-data-progress',schemaVersion:p.VERSION,requestId:message.requestId,ownerRequestId:message.ownerRequestId,receivedBytes});
    if(work?.kind==='components'&&(work.requestId===message.ownerRequestId||message.ownerRequestId==='athena-preload')&&!work.cancelled&&!work.stale)emit({progress});
   }):['legacy-components','liquid-glass-migration'].includes(message.operation)?
    await loadLegacyComponents(message.dataId,abort.signal,message.operation==='liquid-glass-migration',message.ownerRequestId==='athena-preload'):
    await json(path,{signal:abort.signal,cache:'no-store'},message.operation);
   if(closed||reads.get(message.requestId)!==task)return;
   trace?.add('data-relay-result',{dataRequestId:message.requestId,outcome:'success',resource:result.source??result.policySource});
   send({type:'v3-audit-data-response',schemaVersion:p.VERSION,requestId:message.requestId,ownerRequestId:message.ownerRequestId,result});
  }catch(error){if(!closed&&reads.get(message.requestId)===task){
   if(error.dataReadFailure&&active?.requestId===message.ownerRequestId)active.dataReadFailure=error.dataReadFailure;
   const code=/^AUDIT_[A-Z_]+$/.test(error.message)?error.message:'AUDIT_DATA_UNAVAILABLE';
   trace?.add('data-relay-result',{dataRequestId:message.requestId,outcome:'error',code,resource:message.operation},true);
   send({type:'v3-audit-data-response',schemaVersion:p.VERSION,requestId:message.requestId,ownerRequestId:message.ownerRequestId,error:code});
  }}
  finally{if(reads.get(message.requestId)===task)reads.delete(message.requestId);}
 }
 async function hashCanonicalText(text,signal){
  const guard=()=>{if(signal.aborted)throw Error('AUDIT_CANCELLED');};
  guard();if(typeof TextEncoder!=='function')throw Error('AUDIT_CRYPTO_UNAVAILABLE');
  const bytes=new TextEncoder().encode(text);
  if(bytes.byteLength>maxIndexBytes)throw Error('AUDIT_ATHENA_INDEX_INVALID');
  if(globalThis.crypto?.subtle){
   try{
    const digest=await globalThis.crypto.subtle.digest('SHA-256',bytes);guard();
    return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
   }catch{guard();}
  }
  if(!hashText)throw Error('AUDIT_CRYPTO_UNAVAILABLE');
  return hashText(text,guard);
 }
 function rpc(type,runId,payload={}){
  const requestId=id('v3-operation'),kind=kindForRun(runId),trace=uiTrace(requestId,runId,kind);trace.add('operation-start',{stage:type.replace('v3-audit-','')});return new Promise((resolve,reject)=>{operations.set(requestId,{resolve,reject,runId,kind,trace});try{send(Object.assign({type,schemaVersion:p.BRIDGE,requestId,runId},payload));}catch(error){trace.add('operation-error',{code:error.message},true);operations.delete(requestId);reject(error);}});
 }
 function readScreenResults(scopeIds,images){
  const byId=new Map(images.map(({scopeNodeId,image})=>[scopeNodeId,image]));
  const unavailable=scopeIds.map(scopeNodeId=>({scopeNodeId,status:'unavailable',reason:'SCREEN_IMAGE_UNAVAILABLE'}));
  const bytes=value=>new Blob([JSON.stringify(value)]).size;
  let remaining=nativeReadResultLimit-bytes(unavailable);
  return unavailable.map(row=>{
   const {scopeNodeId}=row;
   const image=byId.get(scopeNodeId);
   if(typeof image==='string'&&image.startsWith('data:image/png;base64,')&&image.length<=remaining){
    const available={scopeNodeId,status:'available',image};
    const added=bytes(available)-bytes(row);
    if(added<=remaining){remaining-=added;return available;}
   }
   return row;
  });
 }
 async function cancelRemoteTextRun(work){
  const remote=work.remoteTextRun;
  if(!remote||remote.cancelling)return;
  remote.cancelling=true;
  const post=async body=>request(endpoint+remote.path,{method:'POST',headers:remote.headers,body:JSON.stringify(body),
   signal:AbortSignal.timeout(8000),keepalive:true});
  try{
   if(work.nativeReadTicket){
    const receipt=nativeReadResponse(work.nativeReadTicket,work.stale?'stale':'cancelled');
    const response=await post(receipt).catch(()=>null);
    if(response?.ok)return;
   }
   await post({status:'cancelled'});
  }catch{/* Best effort when the plugin closes or Proxy is unreachable. */}
 }
 function abortWork(work){
  void cancelRemoteTextRun(work);
  work.abort.abort();
 }
 async function analyze(work,capture){
  const uxWriter=Array.isArray(capture.textReport.facts.scopes);
  const images=uxWriter&&Array.isArray(capture.textReport.facts.overlayScreens)?capture.textReport.facts.overlayScreens:[];
  if(Object.hasOwn(capture.textReport.facts,'overlayScreens')){
   const facts=Object.assign({},capture.textReport.facts);delete facts.overlayScreens;
   capture=Object.assign({},capture,{textReport:Object.assign({},capture.textReport,{facts})});
  }
  let modelPending=true;
  try{
   current(work);work.phase='model';work.capture=capture;work.trace.add('stage',{stage:work.phase});
   emit({progress:'Проверяем тексты по редакционным правилам…'});
   const report=uxWriter?Object.assign({},capture.textReport,{reportKind:'apollo-ux-writer-report'},work.perScreenCapture?
    {facts:Object.assign({},capture.textReport.facts,{pendingScopes:capture.deferredScopes})}:{}):capture.textReport;
   const inputKey=uxWriter?createInputKey():null;
   const headers={'Content-Type':'application/json'};
   if(inputKey)headers[inputKeyHeader]=inputKey;
   const supportsScreenRead=uxWriter&&work.nativeScreenRead;
   if(supportsScreenRead)headers[NATIVE_READ_HEADER]=NATIVE_READ;
   current(work);
   // An opted-in launch can already exist on Proxy when local Stop fires. Keep its response readable to recover its ID.
   let value=await json(codexRunsPath,{method:'POST',headers,body:textRequestBody(report,images),
    signal:supportsScreenRead?AbortSignal.timeout(30000):work.abort.signal});
   let run=value.run;if(!run||!p.id(run.id))throw Error('AUDIT_FAILED');const remoteId=run.id;
   const remotePath=codexRunsPath+'/'+encodeURIComponent(remoteId);
   if(supportsScreenRead&&run.nativeReadVersion===NATIVE_READ&&!['completed','failed','cancelled'].includes(run.status))
    work.remoteTextRun={path:remotePath,headers};
   if(closed||work.cancelled||work.stale){void cancelRemoteTextRun(work);return;}
   current(work);
   const screenIds=new Set(supportsScreenRead ? (report.facts.pendingScopes||report.facts.scopes).map(scope=>scope.nodeId) : []);
   const answered=new Set();
   while(true){
    current(work);
    if(run.id!==remoteId)throw Error('AUDIT_FAILED');
    if(['completed','failed','cancelled'].includes(run.status))work.remoteTextRun=null;
    Object.assign(work,readEditorialRunDetails(run,'ux-writer-v2'));
    if(uxWriter&&run.partialValidation&&Array.isArray(run.partialValidation.findings)&&run.partialValidation.coverage?.status==='partial')work.partialValidation=run.partialValidation;
    if(inputKey&&run.agentInputAvailable===true&&!agentInputAccess){
     agentInputAccess={runId:remoteId,key:inputKey};
     emit({agentInput:{available:true,loading:false,error:''}});
    }
    if(run.status==='cancelled'){finish(work,null,true);return;}
    if(run.status==='failed')throw Error(uxWriter&&typeof run.error?.code==='string'?run.error.code:'AUDIT_FAILED');
    if(run.status==='completed'){
     let validation=run.validation;
     if(!validation||!Array.isArray(validation.findings))throw Error('AUDIT_FAILED');
     const nodes=new Set(capture.textReport.facts.texts.map(fact=>fact.node.id));
     if(uxWriter){
       const targets=new Set((capture.textTargets||[]).map(target=>target.nodeId));
       if(validation.skillId!=='ux-writer-v2'||!Array.isArray(validation.coverageGaps)||!validation.coverageGaps.every(value=>typeof value==='string')
         ||validation.findings.some(finding=>!nodes.has(finding?.nodeId)||!targets.has(finding.nodeId)||!Array.isArray(finding.sources)))throw Error('UX_WRITER_RESPONSE_INVALID');
      if(Object.prototype.hasOwnProperty.call(validation,'unverifiedTexts'))validation=Object.assign({},validation,{unverifiedTexts:normalizeUnverifiedTexts(validation.unverifiedTexts,nodes,targets)});
      if(Object.hasOwn(validation,'coverageNotes')&&(!Array.isArray(validation.coverageNotes)||
       !validation.coverageNotes.every(note=>typeof note==='string'&&note.trim())))validation=Object.assign({},validation,{coverageNotes:[]});
     }else if(typeof validation.responseMarkdown!=='string'||validation.findings.some(finding=>finding.nodeId&&!nodes.has(finding.nodeId)))throw Error('AUDIT_FAILED');
     modelPending=false;
     const verified=await rpc('v3-audit-verify',work.requestId);current(work);
     if(uxWriter)work.findingSummary=findingSummary(validation,nodes);
     if(uxWriter)work.validation=validation;
     acceptedReviewProof=uxWriter?{localRunId:work.requestId,remoteRunId:remoteId,reviewScope:verified.reviewScope||null,
      platform:['iOS','Android'].includes(work.settings.pickerLabel)?'abm':'ab'}:null;
     work.telemetryResult=validation;emit({texts:{result:validation,capture,runId:work.requestId,settings:work.settings,stale:false,drafts:{},applied:{}}});finish(work);return;
    }
    const readKind=work.perScreenCapture&&run.nativeRead?.kind==='ux-screen-texts'?'ux-screen-texts':'ux-screen-images';
    const ticket=supportsScreenRead ? nativeReadRequest(run,readKind,screenIds) : null;
    if(ticket&&!answered.has(ticket.id)){
     answered.add(ticket.id);
     const body=value=>JSON.stringify(nativeReadResponse(ticket,value));
     work.nativeReadTicket=ticket;
     const timings=ticket.screenIds.map(scopeNodeId=>({kind:readKind,scopeNodeId,startedAt:Date.now(),outcome:'running'}));
     work.nativeReads.push(...timings);
     let collectionDurationMs;
     let results;
     try{
      if(readKind==='ux-screen-texts'){
       const reply=await rpc('v3-audit-read-texts',work.requestId,{scopeIds:ticket.screenIds});
       current(work);
       if(!reply.textCapture||reply.textCapture.scopeNodeId!==ticket.screenIds[0]||!reply.capture?.textReport)throw Error('EDITORIAL_NATIVE_READ_INVALID');
       const details=readTextReadDiagnostic(reply.textReadDiagnostic);if(details)timings[0].details=details;
       capture=reply.capture;work.capture=capture;results=[reply.textCapture];
       const duration=reply.textCapture.report?.scan?.durationMs;
       if(Number.isFinite(duration)&&duration>=0)collectionDurationMs=duration;
      }else{
       const reply=await rpc('v3-audit-read-screens',work.requestId,{scopeIds:ticket.screenIds});
       results=readScreenResults(ticket.screenIds,reply.textScreens||[]);
      }
     }catch(error){
      for(const timing of timings){
       const details=readTextReadDiagnostic(error.reply?.textReadDiagnostic);if(details)timing.details=details;
       if(/^[A-Z][A-Z_]{1,79}$/.test(error.message||''))timing.failureCode=error.message;
       const failure=readCaptureFailure(error.reply?.captureFailure);
       if(failure){timing.details??={scopeNodeId:timing.scopeNodeId,timings:{}};timing.details.failure=failure;}
      }
      if(error.message==='EDITORIAL_NATIVE_READ_INVALID')throw error;
      results=error.message==='AUDIT_SOURCE_CHANGED'?'stale':readKind==='ux-screen-texts'?
       ticket.screenIds.map(scopeNodeId=>({scopeNodeId,status:'unavailable',reason:error.message==='AUDIT_SCOPE_UNAVAILABLE'?'Экран недоступен.':'Не удалось прочитать экран.'})):readScreenResults(ticket.screenIds,[]);
     }finally{
      for(const timing of timings){
       timing.durationMs=Math.max(0,Date.now()-timing.startedAt);
       if(timing.details?.nativeOperationMs<=timing.durationMs)timing.nativeRoundTripOverheadMs=timing.durationMs-timing.details.nativeOperationMs;
       timing.outcome=work.cancelled?'cancelled':work.stale||results==='stale'?'stale':
        Array.isArray(results)?(results.find(row=>row.scopeNodeId===timing.scopeNodeId)?.status==='available'?'completed':'unavailable'):'error';
       if(collectionDurationMs!==undefined)timing.collectionDurationMs=collectionDurationMs;
      }
     }
     current(work);
     const transport={headers,signal:work.abort.signal};
     const submitAt=Date.now();
     try{value=await json(remotePath,{...transport,method:'POST',body:body(results)}).catch(error=>{
      if(error.message!=='EDITORIAL_NATIVE_READ_UNAVAILABLE')throw error;
      return json(remotePath,{...transport,cache:'no-store'});
     });}finally{for(const timing of timings)timing.submitDurationMs=Math.max(0,Date.now()-submitAt);}
     work.nativeReadTicket=null;
     run=value.run;
     if(!run)throw Error('AUDIT_FAILED');
     continue;
    }
    emit({progress:typeof run.message==='string'&&run.message.trim()?run.message:'Проверяем тексты по редакционным правилам…'});
    await new Promise(resolve=>{const timer=setTimeout(done,pollDelay);function done(){clearTimeout(timer);work.abort.signal.removeEventListener('abort',done);resolve();}work.abort.signal.addEventListener('abort',done,{once:true});});current(work);
    value=await json(remotePath,{...(supportsScreenRead ? {headers} : {}),signal:work.abort.signal,cache:'no-store'});current(work);run=value.run;if(!run)throw Error('AUDIT_FAILED');
   }
  }catch(error){
   work.modelFailed=uxWriter&&modelPending&&(['AUDIT_FAILED','UX_WRITER_RESPONSE_INVALID'].includes(error.message)||
    !messages[error.message]&&!/^UX_WRITER_|^AUDIT_|^CODEX_INPUT_BUDGET_|^EDITORIAL_NATIVE_READ_/.test(error.message));
   finish(work,error,work.cancelled);
  }
 }
 const api={
  reviewEvidence(){
   return acceptedReviewProof?.localRunId===state.texts.runId?Object.assign({},state.texts,acceptedReviewProof):null;
  },
  getState:()=>state,subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},busy:()=>Boolean(active||operation||corporateBatch),
  removeReplacedGlyph26(ids){
   if(!state.result||!Array.isArray(ids))return;
   const removed=new Set(ids),before=state.result.visibleViews?.glyph26||[],entries=before.filter(item=>!removed.has(item.id));
   if(entries.length===before.length)return;
   const glyph26=Object.assign({},state.result.glyph26,{findings:(state.result.glyph26?.findings||[]).filter(item=>!removed.has(item.nodeId)),
    resolvedNodeIds:Array.from(new Set((state.result.glyph26?.resolvedNodeIds||[]).concat(before.filter(item=>removed.has(item.id)).map(item=>item.id))))});
   emit({stale:true,result:Object.assign({},state.result,{glyph26,
    visibleViews:Object.assign({},state.result.visibleViews,{glyph26:entries}),report:Object.assign({},state.result.report,{glyph26})})});
  },
  snapshot(kind='components'){
   if(!['components','texts'].includes(kind))throw Error('AUDIT_REQUEST_INVALID');
   const saved=kind==='components'?state.result:state.texts.result,attempt=state.attempts[kind],work=active?.kind===kind?active:null;
   const acceptedRunId=kind==='components'?state.runId:state.texts.runId,capture=kind==='components'?state.result:state.texts.capture;
   const settings=(kind==='components'?state.resultSettings:state.texts.settings)||work?.settings||attempt?.settings||null;
   const stale=kind==='components'?state.stale:state.texts.stale;
   const originalPayload=saved?(kind==='components'?saved:{capture,validation:saved}):null;
   return JSON.parse(JSON.stringify({engine:'apollo-v3',kind,runId:acceptedRunId||work?.requestId||attempt?.requestId||null,pluginBuildId,dataId:capture?.dataId||work?.capture?.dataId||attempt?.capture?.dataId||null,settings,
    hasAcceptedResult:!!saved,status:!saved?'diagnostic':work?'checking-with-saved-result':stale?'stale':'accepted',stale:!!stale,
    pending:work?{requestId:work.requestId,phase:work.phase,settings:work.settings,stopping:!!work.cancelled}:null,
    error:state.kind===kind?state.error:'',notice:state.kind===kind?state.notice:'',operation:Object.assign({},state.operation,{runId:operation?.runId||null}),
    lastAttempt:attempt?{requestId:attempt.requestId,phase:attempt.phase,cancelled:attempt.cancelled,error:attempt.error,modelFailed:attempt.modelFailed,editorialDiagnostics:attempt.editorialDiagnostics,editorialCheck:attempt.editorialCheck,captureFailure:attempt.captureFailure,imageDiagnostics:attempt.imageDiagnostics,imageDiagnosticsTruncated:attempt.imageDiagnosticsTruncated}:null,
    originalPayload,...(kind==='texts'?{nativeReadSummary:nativeReadSummary(work||attempt),partialPayload:!(work||attempt)?.validation&&(work||attempt)?.partialValidation?{capture:(work||attempt).capture,validation:(work||attempt).partialValidation}:null}:{}),staleActionIds:kind==='components'&&state.staleActionIds?.length?state.staleActionIds:undefined,
    paintFixes:kind==='components'&&state.paintFixes.length?state.paintFixes:undefined,sourceChange:state.sourceChange,trace:{droppedSessions:droppedTraces[kind],sessions:traces[kind].map(entry=>({requestId:entry.requestId,runId:entry.runId,ui:entry.ui?.snapshot()||null,native:entry.native}))},diagnosticCapture:saved?null:work?.capture||attempt?.capture||null}));
  },
  download(kind='components'){
   const snapshot=api.snapshot(kind),name='apollo-v3-'+kind+'-'+(snapshot.runId||'diagnostic').replace(/[^a-zA-Z0-9_-]/g,'-')+'.json';
   downloadJson(name,JSON.stringify(snapshot,null,2));return snapshot;
  },
  textDiagnostic(){
   const latest=active?.kind==='texts'?active:state.attempts.texts;
   if(!latest)return null;
   const tracesForAttempt=traces.texts.filter(entry=>entry.runId===latest.requestId);
   const lastAttempt=editorialAttemptSnapshot(Object.assign({status:'running'},latest));
   if(lastAttempt.status==='cancelled'||!(lastAttempt.error==='CODE_UPDATE_IN_PROGRESS'||/^(AUDIT|UX_WRITER|OPENROUTER|CODEX|CLAUDE)_[A-Z_]{1,80}$/.test(lastAttempt.error||'')))delete lastAttempt.error;
   if(latest.dataReadFailure)lastAttempt.dataReadFailure=latest.dataReadFailure;
   if(latest.captureFailure)lastAttempt.captureFailure=latest.captureFailure;
   if(latest.imageDiagnostics?.length)lastAttempt.imageDiagnostics=latest.imageDiagnostics.map(readImageDiagnostic).filter(Boolean);
   if(latest.imageDiagnosticsTruncated)lastAttempt.imageDiagnosticsTruncated=true;
   const change=diagnosticSourceChange(latest.sourceChange);
   if(change)lastAttempt.sourceChange=change;
   if(latest.findingSummary)lastAttempt.findingSummary=latest.findingSummary;
   const validation=latest.validation||latest.partialValidation,capture=latest.capture;
   let result;
   if(validation&&capture?.textReport){
    const texts=new Map(capture.textReport.facts.texts.map(row=>[row.node.id,row]));
    result={status:latest.status||'running',coverage:validation.coverage,coverageGaps:validation.coverageGaps,unverifiedTexts:validation.unverifiedTexts,
     findings:validation.findings.map(row=>Object.assign({},row,{screenId:texts.get(row.nodeId)?.scopeNodeId??null,before:texts.get(row.nodeId)?.text??null})),screenFindings:validation.screenFindings||[]};
   }
   return {skill:'ux-writer',pluginBuildId,lastAttempt,...(result?{result}:{}),nativeReadSummary:nativeReadSummary(latest),trace:tracesForAttempt.flatMap(entry=>
    [safeTrace(entry.ui?.snapshot()),safeTrace(entry.native)].filter(Boolean))};
  },
  downloadTextDiagnostic(){
   const diagnostic=api.textDiagnostic();
   if(diagnostic)downloadJson('ux-writer-diagnostics.json',JSON.stringify(diagnostic,null,2));
  },
  async downloadAgentInput(){
   const access=agentInputAccess;
   if(closed||!access||!state.agentInput.available||state.agentInput.loading)return;
   emit({agentInput:{available:true,loading:true,error:''}});
   let unavailable=false;
   try{
    const response=await request(endpoint+'/v1/analyze/codex/runs/'+encodeURIComponent(access.runId)+'/input',{
     headers:{[inputKeyHeader]:access.key},cache:'no-store',signal:AbortSignal.timeout(15000),
    });
    unavailable=response.status===404;
    if(!response.ok||!response.headers.get('content-type')?.startsWith('application/json'))throw Error('UX_WRITER_INPUT_UNAVAILABLE');
    const content=await response.text();
    if(closed||agentInputAccess!==access)return;
    downloadJson('apollo-ux-writer-input-'+access.runId+'.json',content);
    emit({agentInput:{available:true,loading:false,error:''}});
   }catch{
    if(!closed&&agentInputAccess===access)emit({agentInput:{available:!unavailable,loading:false,
     error:unavailable?'Исходный JSON больше недоступен. Запусти проверку заново.':'Не удалось скачать исходный JSON. Попробуй ещё раз.'}});
   }
  },
  async readData(){const value=await json('/v1/audit-data/manifest',{cache:'no-store'});if(value?.schemaVersion!=='apollo.v3-audit-data.v1'||!p.hash(value.dataId)||!Array.isArray(value.files)||!value.files.every(file=>p.hash(file.id)&&Array.isArray(file.roles)))throw Error('AUDIT_DATA_INVALID');return value;},
  start({requestId,kind='components',uiPreferences:settings}){
   if(closed||api.busy())return false;const work=begin(requestId,kind,settings);
   work.nativeScreenRead=kind==='texts'&&readNativeReadVersion()===NATIVE_READ;
   work.perScreenCapture=work.nativeScreenRead&&readNativeReadKinds().includes('ux-screen-texts');
   send({type:'v3-audit-run',schemaVersion:p.BRIDGE,requestId,kind,channel:settings.pickerLabel,pageType:settings.pageTypeId,
    shellAuditEnabled:settings.shellAuditEnabled,...(work.nativeScreenRead ? {nativeScreenRead:true} : {}),...(work.perScreenCapture?{perScreenCapture:true}:{})});return true;
  },
  stop(){
   if(operation||corporateBatch||!active||active.cancelled)return false;
   const work=active;work.trace.add('cancel-request',{stage:work.phase});work.cancelled=true;abortWork(work);send({type:'v3-audit-cancel',schemaVersion:p.BRIDGE,requestId:work.requestId});
   cancelOperations(work.requestId,'AUDIT_CANCELLED');
   if(work.phase==='model')finish(work,null,true);else emit({stopping:true,progress:'Останавливаем проверку…'});return true;
  },
  invalidate(){
   if(corporateBatch)corporateBatch.interrupted=true;
   for(const kind of ['components','texts']){const runId=active?.kind===kind?active.requestId:kind==='components'?state.runId:state.texts.runId;relayTrace(runId)?.add('context-invalidated',{callsite:'ui-context-invalidate'},true);}
   send({type:'v3-audit-invalidate',schemaVersion:p.BRIDGE,requestId:id('v3-context')});
   if(state.runId||state.texts.runId)emit({stale:!!state.runId,texts:Object.assign({},state.texts,{stale:!!state.texts.runId})});
   if(active){active.stale=true;abortWork(active);send({type:'v3-audit-cancel',schemaVersion:p.BRIDGE,requestId:active.requestId});if(active.phase==='model'){cancelOperations(active.requestId,'AUDIT_SOURCE_CHANGED');finish(active,Error('AUDIT_SOURCE_CHANGED'));}}
  },
  async focus(runId,focusActionId){
  if(closed||api.busy()||!kindForRun(runId)||!p.id(focusActionId))return false;
  try{await rpc('v3-audit-focus',runId,{focusActionId});return true;}
  catch(error){
   if(!closed&&!api.busy()&&kindForRun(runId)&&error.message!=='AUDIT_CANCELLED')
    emit({texts:runId===state.texts.runId&&error.reply?.stale?Object.assign({},state.texts,{stale:true}):state.texts,
     stale:state.stale||runId===state.runId&&error.reply?.stale===true,
     operation:{busy:false,status:'error',message:readable(error.message)}});
   return false;
  }
 },
  async action(actionId){if(!state.result?.mutationAvailable)return false;return api.operate('v3-audit-action',state.runId,{actionId});},
  async replaceAllCorporate(runId){
   if(closed||api.busy()||runId!==state.runId||state.stale||!state.result?.mutationAvailable)return false;
   const findings=()=>state.result.visibleViews.themization||[];
   let staleIds=new Set(state.staleActionIds);
   const targets=new Map();
   for(const item of findings()){
    const action=directCorporateAction(item);
    if(item.nodeId&&action&&!staleIds.has(action.id))targets.set(item.nodeId,item.replacementComponentKey);
   }
   if(!targets.size)return false;

   const batch={interrupted:false};corporateBatch=batch;
   let replaced=0,restored=0,reason='';
   const sourceChanged=()=>batch.interrupted||state.stale||!state.result?.mutationAvailable;
   try{
    emit({operation:{busy:true,status:'applying',message:'Заменяем компоненты…'}});
    let currentByNode=new Map(findings().map(item=>[item.nodeId,item]));
    for(const [nodeId,targetKey] of targets){
     if(closed)return false;
     const current=currentByNode.get(nodeId);
     if(!current)continue; // A parent swap can resolve nested findings in the same scope.
     const action=directCorporateAction(current);
     if(!action||current.replacementComponentKey!==targetKey||staleIds.has(action.id)){
      reason=readable('AUDIT_ACTION_SOURCE_CHANGED');break;
     }
     const stepRunId=state.runId;
     const applied=await api.operate('v3-audit-action',stepRunId,{actionId:action.id},batch);
     if(applied===true)replaced++;
     if(applied==='restored')restored++;
     if(closed)return false;
     if(!applied){
      reason=state.operation.message||state.error||readable('AUDIT_ACTION_FAILED');break;
     }
     if(state.runId===stepRunId||sourceChanged()){
      reason=state.error||readable('AUDIT_SOURCE_CHANGED');break;
     }
     currentByNode=new Map(findings().map(item=>[item.nodeId,item]));
     staleIds=new Set(state.staleActionIds);
    }
    return !reason&&!restored;
   }finally{
    corporateBatch=null;
    const summary=`Заменено ${replaced} из ${targets.size}.`;
    const skipped=restored?`Пропущено после отката — ${restored}.`:'';
    emit({operation:{busy:false,status:reason||restored?'error':'success',message:[summary,skipped,reason].filter(Boolean).join(' ')}});
   }
  },
  editText(nodeId,text){
   if(api.busy()||state.texts.stale||typeof text!=='string'||!state.texts.result?.findings?.some(f=>f.nodeId===nodeId&&typeof f.replacement==='string'))return false;
   emit({texts:Object.assign({},state.texts,{drafts:Object.assign({},state.texts.drafts,{[nodeId]:text})})});return true;
  },
  async replaceTexts(nodeIds){
   if(!Array.isArray(nodeIds)||nodeIds.length!==1)return false;
   const replacements=textReplacements(state.texts,nodeIds);
   if(!replacements.length)return false;
   return api.operate('v3-audit-text-replace',state.texts.runId,{replacements});
  },
  async replaceTextGroup(runId,tabId,groupKey){
   const texts=state.texts;
   if(texts.runId!==runId||api.busy()||!['errors','clarifications'].includes(tabId)||typeof groupKey!=='string')return false;
   const groups=groupedTextFindings(texts,textReviewGroups(texts.result,texts.applied)[tabId]);
   const replacements=groups.find(group=>group.key===groupKey)?.replacements;
   if(!replacements?.length)return false;
   return api.operate('v3-audit-text-replace',runId,{replacements});
  },
  async operate(type,runId,payload,batch=null){
   const saved=runId===state.runId?{stale:state.stale}:runId===state.texts.runId?state.texts:null;
   if(closed||active||operation||corporateBatch!==batch||batch?.interrupted||!saved||saved.stale||type==='v3-audit-action'&&state.staleActionIds?.includes(payload.actionId))return false;
   let appliedTelemetry=null;try{appliedTelemetry=telemetry?.begin(runId===state.texts.runId?'ux-writer-v2':'design-check','apply',{parentId:telemetryRuns.get(runId)||null});}catch(_){}
   const task={runId};operation=task;emit({operation:{busy:true,status:'applying',message:'Применяем исправление…'}});
   try{const reply=await rpc(type,runId,payload);if(operation!==task){appliedTelemetry?.finish('cancelled');return false;}
    try{appliedTelemetry?.finish('completed',{applied:type==='v3-audit-text-replace'?Object.keys(confirmedTextReplacements(state.texts,runId,payload.replacements,reply.textReplacements)).length:p.readPaintFix(reply.paintFix)?1:null});}catch(_){}
    if(reply.recheckRequestId){
     operation=null;const work=begin(reply.recheckRequestId,'components',state.resultSettings,true,runId);emit({stale:true});
     if(batch)await work.settled;
    }
    else{
     operation=null;
     const paintFix=p.readPaintFix(reply.paintFix);
     const paintFixes=type==='v3-audit-action'&&runId===state.runId&&paintFix
      ?state.paintFixes.concat(paintFix):state.paintFixes;
     emit({paintFixes,texts:type==='v3-audit-text-replace'&&runId===state.texts.runId?Object.assign({},state.texts,{stale:state.texts.stale||!!reply.stale,applied:confirmedTextReplacements(state.texts,runId,payload.replacements,reply.textReplacements)}):state.texts,operation:{busy:false,status:'success',message:reply.message||''}});
    }return true;
   }catch(error){
    try{appliedTelemetry?.finish('failed');}catch(_){}
    if(operation!==task)return false;
    operation=null;const reply=error.reply;
    if(reply?.recheckRequestId){
     const work=begin(reply.recheckRequestId,'components',state.resultSettings,true,runId);
     work.actionError=componentSwapMessage(error.message);
     emit({stale:true});
     if(batch){
      await work.settled;
      if(error.message==='AUDIT_COMPONENT_SWAP_RESTORED'&&reply.mutationStarted===true)return 'restored';
     }
    }
    else{
     const textAction=type==='v3-audit-text-replace';
     const textStale=textAction&&['AUDIT_SOURCE_CHANGED','AUDIT_ACTION_SOURCE_CHANGED','AUDIT_SCOPE_UNAVAILABLE','AUDIT_SESSION_UNAVAILABLE'].includes(error.message);
     const applied=textAction?confirmedTextReplacements(state.texts,runId,payload.replacements,reply?.textReplacements):state.texts.applied;
     const confirmedCount=textAction?Object.keys(applied).length-Object.keys(state.texts.applied||{}).length:0;
     const partial=textAction&&reply?.mutationStarted;
     const message=textAction&&error.message==='AUDIT_ACTION_FAILED'?'Не удалось завершить замену текста.'+
       (partial?'':' Повтори проверку текстов.'):readable(error.message);
     emit({stale:state.stale||runId===state.runId&&reply?.stale===true,
      texts:runId===state.texts.runId?Object.assign({},state.texts,{stale:state.texts.stale||!!reply?.stale||textStale,applied}):state.texts,
      operation:{busy:false,status:'error',message:message+(partial?' Заменено текстовых слоёв: '+confirmedCount+'. Часть текста могла измениться. Повтори проверку текстов.':'')}});
    }return false;
   }
  },
  accept(message){
   if(closed)return!!message?.type?.startsWith('v3-audit-');
   if(message?.type==='v3-audit-data-request'){void serve(message);return true;}
   if(message?.type==='v3-audit-data-cancel'){
    if(message.schemaVersion!==p.VERSION||!p.exact(message,['type','schemaVersion','requestId','ownerRequestId']))return true;
    const task=reads.get(message.requestId);if(task?.ownerRequestId===message.ownerRequestId){relayTrace(task.ownerRequestId)?.add('data-relay-cancelled',{dataRequestId:message.requestId});reads.delete(message.requestId);task.abort.abort();}return true;
   }
   if(!message?.type?.startsWith('v3-audit-')||message.schemaVersion!==p.BRIDGE)return false;
   if(message.type==='v3-audit-liquid-glass-sync'){
    const history=liquidGlassHistory;
    if(!history||message.runId!==state.runId||message.runId!==history.runId||!state.result||!Number.isSafeInteger(message.sequence)||message.sequence<=history.sequence||!Array.isArray(message.updates)||message.updates.length>history.entries.size)return true;
    const ids=new Set();
    for(const update of message.updates){
     if(!history.entries.has(update?.id)||ids.has(update.id)||!['legacy','current','unknown'].includes(update.status)||update.status==='legacy'&&(update.classification!=='violation'||!['reason','matchBasis','source'].every(key=>update[key]===null||typeof update[key]==='string'&&update[key].length<=160)))return true;
     ids.add(update.id);
    }
    history.sequence=message.sequence;
    const entries=new Map((state.result.visibleViews.liquidGlass||[]).map(item=>[item.id,item]));
    const resolved=new Set(state.result.liquidGlass?.resolvedNodeIds||[]);
    for(const update of message.updates){
     if(update.status==='unknown'){history.unknown.add(update.id);continue;}
     history.unknown.delete(update.id);
     if(update.status==='current'){entries.delete(update.id);resolved.add(update.id);continue;}
     entries.set(update.id,Object.assign({},history.entries.get(update.id),{liquidGlassStatus:update.classification,liquidGlassReason:update.reason,liquidGlassMatchBasis:update.matchBasis,liquidGlassSource:update.source}));resolved.delete(update.id);
    }
    const ordered=Array.from(history.entries.keys()).filter(id=>entries.has(id)).map(id=>entries.get(id));
    const liquidGlass=Object.assign({},state.result.liquidGlass,{syncUnknownIds:Array.from(history.unknown),resolvedNodeIds:Array.from(resolved)});
    emit({stale:true,result:Object.assign({},state.result,{liquidGlass,visibleViews:Object.assign({},state.result.visibleViews,{liquidGlass:ordered}),report:Object.assign({},state.result.report,{liquidGlass:Object.assign({},liquidGlass,{findings:ordered})})})});
    return true;
   }
   if(message.type==='v3-audit-glyph26-sync'){
    const history=glyph26History;
    if(!history||message.runId!==state.runId||message.runId!==history.runId||!Number.isSafeInteger(message.sequence)||message.sequence<=history.sequence||!Array.isArray(message.updates)||message.updates.length>history.entries.size)return true;
    const key=value=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value);
    if(message.updates.some(item=>!history.entries.has(item?.id)||!['legacy','current','unknown'].includes(item.status)||item.status==='legacy'&&(!['violation','warning'].includes(item.classification)||!key(item.sourceKey)||(item.targetKey!==null&&!key(item.targetKey))||typeof item.ruleId!=='string'||item.ruleId.length>160||typeof item.reason!=='string'||item.reason.length>80)))return true;
    history.sequence=message.sequence;
    const entries=new Map((state.result.visibleViews.glyph26||[]).map(item=>[item.id,item]));
    const findings=new Map((state.result.glyph26?.findings||[]).map(item=>[item.nodeId,item]));
    const resolved=new Set(state.result.glyph26?.resolvedNodeIds||[]);
    for(const update of message.updates){
     if(update.status==='unknown'){history.unknown.add(update.id);continue;}
     history.unknown.delete(update.id);
     if(update.status==='current'){entries.delete(update.id);findings.delete(update.id);resolved.add(update.id);continue;}
     const original=history.entries.get(update.id);
     entries.set(update.id,Object.assign({},original,{componentKey:update.sourceKey,glyph26Status:update.classification,glyph26Reason:update.reason}));
     findings.set(update.id,Object.assign({},history.findings.get(update.id)||{nodeId:update.id,name:original.name,path:original.fullPath},{classification:update.classification,reason:update.reason,ruleId:update.ruleId,sourceKey:update.sourceKey,targetKey:update.targetKey}));
     resolved.delete(update.id);
    }
    const ordered=Array.from(history.entries.keys()).filter(id=>entries.has(id));
    const glyph26=Object.assign({},state.result.glyph26,{status:history.unknown.size?'incomplete':history.status,
     findings:ordered.map(id=>findings.get(id)).filter(Boolean),resolvedNodeIds:Array.from(resolved),syncUnknownIds:Array.from(history.unknown)});
    emit({stale:true,result:Object.assign({},state.result,{glyph26,visibleViews:Object.assign({},state.result.visibleViews,{glyph26:ordered.map(id=>entries.get(id))}),report:Object.assign({},state.result.report,{glyph26})})});
    return true;
   }
   if(message.type==='v3-audit-invalidated'){
    const kind=kindForRun(message.runId);if(kind)nativeTrace(message,kind,message.runId,message.runId);
    if(message.runId===state.runId||message.runId===state.texts.runId)emit({sourceChange:sourceChange(message.sourceChange)});
    if(message.runId===state.runId)emit({stale:true});if(message.runId===state.texts.runId)emit({texts:Object.assign({},state.texts,{stale:true})});
    if(message.runId===active?.requestId){active.sourceChange=sourceChange(message.sourceChange);active.stale=true;abortWork(active);if(active.phase==='model'){cancelOperations(active.requestId,'AUDIT_SOURCE_CHANGED');finish(active,Error('AUDIT_SOURCE_CHANGED'));}}return true;
   }
    if(message.type==='v3-audit-actions-invalidated'){
     if(message.runId===state.runId&&Array.isArray(message.actionIds)&&message.actionIds.every(p.id)){
      nativeTrace(message,'components',message.runId,message.runId);
      emit({staleActionIds:Array.from(new Set((state.staleActionIds||[]).concat(message.actionIds)))});
     }
     return true;
    }
   if(message.type.startsWith('v3-audit-operation-')){
    const task=operations.get(message.requestId);if(!task||task.runId!==message.runId)return true;
    nativeTrace(message,task.kind,message.requestId,task.runId);task.trace.add('operation-terminal',Object.assign({},sourceChange(message.sourceChange)||{},{code:message.code,outcome:message.type==='v3-audit-operation-result'?'success':'error',mutationStarted:message.mutationStarted}),message.type!=='v3-audit-operation-result');
    operations.delete(message.requestId);
    if(message.type==='v3-audit-operation-result')task.resolve(message);else task.reject(Object.assign(Error(message.code||'AUDIT_ACTION_FAILED'),{reply:message}));return true;
   }
   const work=active;if(!work||message.requestId!==work.requestId)return true;
   if(message.type==='v3-audit-progress'){if(!work.cancelled&&!work.stale&&typeof message.progress?.message==='string'){if(work.progressStage!==message.progress.stage){work.progressStage=message.progress.stage;work.trace.add('stage',{stage:message.progress.stage,checked:message.progress.checked,total:message.progress.total});}emit({progress:message.progress.message});}return true;}
   if(message.type==='v3-audit-cancelling'){emit({stopping:true});return true;}
   if(message.type==='v3-audit-error'||message.type==='v3-audit-cancelled'){
    nativeTrace(message,work.kind,work.requestId,work.requestId);
    const failure=work.kind==='texts'&&readCaptureFailure(message.failure);
    if(failure)work.captureFailure=Object.assign({callsite:'text-collection'},failure);
    if(message.sourceChange){work.sourceChange=sourceChange(message.sourceChange);emit({sourceChange:work.sourceChange});}
    finish(work,Error(message.code||'AUDIT_FAILED'),work.cancelled);return true;
   }
   if(message.type==='v3-audit-result'){
    if(work.cancelled||work.stale){finish(work,Error('AUDIT_SOURCE_CHANGED'),work.cancelled);return true;}
    const result=message.result;
    const discovered=work.perScreenCapture&&result?.dataId===null&&Array.isArray(result.deferredScopes)&&result.deferredScopes.length>0&&
     new Set(result.deferredScopes.map(scope=>scope?.nodeId)).size===result.deferredScopes.length&&
     result.deferredScopes.every(scope=>typeof scope?.nodeId==='string'&&/^[a-zA-Z0-9:;_-]{1,160}$/.test(scope.nodeId)&&typeof scope.name==='string'&&Number.isFinite(scope.width)&&scope.width>=0)&&
     result.textReport?.facts?.texts?.length===0&&result.textReport?.facts?.scopes?.length===0;
    if(message.kind!==work.kind||result?.runId!==work.requestId||!(work.perScreenCapture?discovered:p.hash(result.dataId))||!Array.isArray(result.textReport?.facts?.texts)||work.kind==='components'&&!result.visibleViews){finish(work,Error('AUDIT_FAILED'));return true;}
    nativeTrace(message,work.kind,work.requestId,work.requestId);work.trace.add('native-result',{stage:'capture',dataId:result.dataId});
    work.capture=result;
    if(work.kind==='texts'&&work.perScreenCapture){const ms=result.textReport?.scan?.durationMs;if(Number.isFinite(ms)&&ms>=0)work.discoveryDurationMs=ms;}
    if(work.kind==='texts')void analyze(work,result);
    else{
     const staleActionIds=Array.isArray(message.staleActionIds)?message.staleActionIds.filter(p.id):[];
     work.telemetryResult=result;statistics?.finish(work.requestId,'native-document',nativeMetrics(result,work.settings));
     liquidGlassHistory={runId:work.requestId,sequence:0,unknown:new Set(),entries:new Map((result.visibleViews?.liquidGlass||[]).map(item=>[item.id,item]))};
     glyph26History={runId:work.requestId,sequence:0,status:result.glyph26?.status||'incomplete',unknown:new Set(),entries:new Map((result.visibleViews?.glyph26||[]).map(item=>[item.id,item])),findings:new Map((result.glyph26?.findings||[]).map(item=>[item.nodeId,item]))};
     emit({result,runId:work.requestId,resultSettings:work.settings,stale:false,staleActionIds,paintFixes:[],sourceChange:sourceChange(message.sourceChange)});
     finish(work);
    }return true;
   }
   return true;
  },
  close(){closed=true;if(active){abortWork(active);active.settle?.();send({type:'v3-audit-cancel',schemaVersion:p.BRIDGE,requestId:active.requestId});}for(const task of reads.values())task.abort.abort();reads.clear();for(const task of operations.values())task.reject(Error('AUDIT_CANCELLED'));operations.clear();listeners.clear();},
 };
 return api;
}
module.exports={createV3UiClient,readable};
