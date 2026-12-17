const {createRunTrace}=require('../../v3-audit/run-trace');

const editorialDiagnosticTools=new Set(['editorial_read_sources','editorial_check','editorial_final']);
const editorialDiagnosticCodes=new Set([
 'EDITORIAL_TOOL_ARGUMENT_INVALID','EDITORIAL_REFERENCES_REQUIRED','EDITORIAL_TOOL_SEQUENCE_INVALID',
 'EDITORIAL_SCREENSHOT_NOT_REVIEWED','EDITORIAL_CHECK_REQUIRED','UX_WRITER_RESPONSE_INVALID',
]);
const editorialCheckDiagnosticReasons=new Set([
 'CHECK_FIELDS','CHECK_ARRAYS','CHECK_LAYER_COUNT','CHECK_OVERLAY_REQUIRED','CHECK_ROLE_FIELDS','CHECK_EXCLUSION_FIELDS',
 'CHECK_UNKNOWN_NODE','CHECK_DUPLICATE_NODE','CHECK_ROLE_FORMAT','CHECK_EXCLUSION_REASON',
]);
const editorialFinalDiagnosticReasons=new Set([
 'FINAL_JSON_INVALID','FINAL_FINDINGS_INVALID','FINAL_FINDING_FIELD_INVALID','FINAL_PRIMARY_GROUP_REQUIRED',
 'FINAL_SOURCES_REQUIRED','FINAL_SOURCES_UNVERIFIED','FINAL_SCREEN_FINDINGS_INVALID','FINAL_SCREEN_FINDING_INVALID',
 'FINAL_VALIDATION_FAILED','PROVIDER_NO_CHOICE','PROVIDER_REFUSAL','PROVIDER_FINISH_LENGTH','PROVIDER_FINISH_FILTER','PROVIDER_FINISH_OTHER','PROVIDER_CONTENT_MISSING',
]);
const editorialFinalDiagnosticFields=new Set([
 'findings','screenFindings','nodeId','scopeNodeId','priority','category','message','replacement','group','sources',
]);
const isEditorialCount=value=>Number.isSafeInteger(value)&&value>=0;
function readEditorialDiagnostics(value){
 if(!Array.isArray(value))return [];
 return value.slice(0,32).filter(entry=>editorialDiagnosticTools.has(entry?.tool)&&editorialDiagnosticCodes.has(entry.code))
  .map(({tool,code,reason,expectedCount,receivedCount,rowNumber,field})=>{
   const diagnostic={tool,code};
   if(tool==='editorial_check'&&code==='EDITORIAL_TOOL_ARGUMENT_INVALID'&&editorialCheckDiagnosticReasons.has(reason)){
    diagnostic.reason=reason;
    if(reason==='CHECK_LAYER_COUNT'&&isEditorialCount(expectedCount)&&isEditorialCount(receivedCount)){
     Object.assign(diagnostic,{expectedCount,receivedCount});
    }
   }
   if(tool==='editorial_final'&&code==='UX_WRITER_RESPONSE_INVALID'){
    if(editorialFinalDiagnosticReasons.has(reason))diagnostic.reason=reason;
    if(Number.isSafeInteger(rowNumber)&&rowNumber>0)diagnostic.rowNumber=rowNumber;
    if(editorialFinalDiagnosticFields.has(field))diagnostic.field=field;
   }
   return diagnostic;
  });
}
const schemaVersion='apollo.editorial-run-diagnostics.v1';
const phases=new Set(['queued','preflight','capture','prepare','approval','role_assignment','primary_check','provider','validation','context_gate','completed']);
const statuses=new Set(['queued','running','awaiting_approval','analyzing','completed','failed','cancelled']);
const stepStatuses=new Set(['started','completed','failed','cancelled','stopped']);
const outcomes=new Set(['completed','complete','partial','draft','brief_insufficient','clarification_required','stopped','classic','fast_track_candidate']);
const providers=new Set(['codex','claude','openrouter','alfagen']);
const roleReasons=new Set(['role-assignment-count','role-assignment-entry','role-assignment-duplicate-node','role-assignment-missing-node','role-assignment-fields','role-assignment-platforms','role-assignment-resources','role-assignment-resources-platform','role-assignment-resources-default']);
const rowReasons=new Set(['FINAL_FINDING_FIELD_INVALID','FINAL_PRIMARY_GROUP_REQUIRED','FINAL_SOURCES_REQUIRED','FINAL_SCREEN_FINDING_INVALID']);
const reviewerFailureReasons=new Set([
 'OUTPUT_PROVIDER_RESPONSE','OUTPUT_NATIVE_ENVELOPE','OUTPUT_NATIVE_REVIEW_ACTION','OUTPUT_NATIVE_TEXT_REQUEST',
 'OUTPUT_FIELDS','OUTPUT_BYTES','OUTPUT_SCREEN_SCOPE','OUTPUT_FAST_TRACK_COVERAGE','OUTPUT_REFERENCE_SCOPE',
 'OUTPUT_ORIGINAL_VALIDATION','OUTPUT_VALIDATION','OUTPUT_ORIGINAL_REVIEW_OBJECT',
 'OUTPUT_ORIGINAL_SCREEN_IDS','OUTPUT_ORIGINAL_METADATA','OUTPUT_ORIGINAL_VERDICT','OUTPUT_ORIGINAL_SCREEN_COUNT',
 'OUTPUT_ORIGINAL_SCREEN_FIELDS','OUTPUT_ORIGINAL_SCREEN_IDENTITY','OUTPUT_ORIGINAL_CLEAN_HAS_RECS',
 'OUTPUT_ORIGINAL_ISSUES_WITHOUT_RECS','OUTPUT_ORIGINAL_UNCHECKED_HAS_RECS','OUTPUT_ORIGINAL_RECOMMENDATION_FIELDS',
 'OUTPUT_ORIGINAL_RECOMMENDATION_ORIGINAL','OUTPUT_ORIGINAL_RECOMMENDATION_VARIANT_TYPE','OUTPUT_ORIGINAL_TEXT_VARIANT_REQUIRED',
 'OUTPUT_ORIGINAL_NON_TEXT_VARIANT','OUTPUT_ORIGINAL_SCREEN_ORDER','OUTPUT_ORIGINAL_REQUIREMENTS',
 'OUTPUT_ORIGINAL_REQUIREMENT_FIELDS','OUTPUT_ORIGINAL_COVERAGE_FIELDS','OUTPUT_ORIGINAL_COVERAGE_MISMATCH',
 'OUTPUT_ORIGINAL_HISTORY_OR_FAST_TRACK','OUTPUT_ORIGINAL_AGENT_STATS','OUTPUT_ORIGINAL_SINCE_LAST',
 'OUTPUT_ORIGINAL_FLOW_RECOMMENDATIONS','OUTPUT_ORIGINAL_STATE_OBJECT','OUTPUT_ORIGINAL_STATE_SERIALIZATION',
 'OUTPUT_ORIGINAL_VISUAL_EVIDENCE_FIELDS','OUTPUT_ORIGINAL_VISUAL_EVIDENCE_SCOPE','OUTPUT_ORIGINAL_RECOMMENDATION_EVIDENCE',
 'OUTPUT_ORIGINAL_REQUIREMENT_EVIDENCE','OUTPUT_ORIGINAL_REQUIREMENT_IMPORTANCE','OUTPUT_ORIGINAL_REQUIREMENT_SCOPE',
 'OUTPUT_ORIGINAL_REQUIREMENT_NEXT_STEP','OUTPUT_ORIGINAL_CONFIRMED_FACTS','OUTPUT_ORIGINAL_PREVIOUS_COMPARISONS',
 'OUTPUT_VISUAL_DRAFT_FIELDS','OUTPUT_VISUAL_SCREEN_SCOPE','OUTPUT_VISUAL_PREVIOUS_SCOPE','OUTPUT_VISUAL_REFERENCE_SCOPE',
 'OUTPUT_VISUAL_VISUAL_SCOPE','OUTPUT_VISUAL_VISUAL_RECEIPT','OUTPUT_VISUAL_REPLACEMENT_ROLE_COUNT','OUTPUT_VISUAL_REPLACEMENT_ROLE_SCOPE',
 'OUTPUT_VISUAL_CHECKER_SCOPE','OUTPUT_VISUAL_ORIGINAL_REVIEW_INVALID',
]);
const reviewerInputReasons=new Set([
 'INPUT_ENVELOPE','INPUT_SOURCE','INPUT_CAPTURE_JSON','INPUT_CAPTURE_BYTES','INPUT_CAPTURE_METADATA',
 'INPUT_FLOW_IDS','INPUT_SCREEN','INPUT_SCREEN_DUPLICATE','INPUT_EDGE','INPUT_REVIEWER_METADATA','INPUT_IMAGES',
 'INPUT_BODY_BYTES','INPUT_IMAGE_RECEIPT','INPUT_IMAGE_SCOPE','INPUT_PNG','INPUT_SECTION_RECEIPT','INPUT_SECTION_SCOPE',
 'INPUT_SECTION_PNG','INPUT_RUN_KEY','INPUT_BODY_JSON','INPUT_RUNTIME_CAPACITY','INPUT_PAYLOAD',
]);
function readReviewerInputFailure(reason,status) {
  return {httpStatus:status,...(reviewerInputReasons.has(reason)?{reason}:{})};
}
const reasonCodes=new Set([
 'TASK_PASSPORT_BRIEF_INSUFFICIENT','passport_missing','brief_insufficient','passport_unverified',
 'transition_unverified','critical_texts_unverified','ux_writer_unknown','ux_writer_not_run','ux_writer_failed',
 'ux_writer_cancelled','ux_writer_running','ux_writer_partial','ux_writer_stale','ux_writer_mismatch',
 'corrections_required','expert_product','expert_legal','expert_financial','original_classic','flow_blocker',
 'analysis_incomplete','readiness_unknown','passport_field_task_type','passport_field_origin','passport_field_goal',
 'passport_field_action','passport_field_required_copy',
]);
const runError=/^(?:UX_WRITER|TASK_PASSPORT|TEXT_REVIEWER|EDITORIAL|OPENROUTER|CODEX|CLAUDE|CLI|AGENT|DATA_RELEASE)_[A-Z_]+$/;
const safeCode=value=>typeof value==='string'&&value.length<=80&&runError.test(value);
const version=/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/;
const safeVersion=value=>typeof value==='string'&&value.length<=80&&version.test(value);
const modelId=/^[a-z0-9][a-z0-9._/:@+-]{0,159}$/i;
const roleFields=['roles','platforms','imageRequests','positionRoles','resources'];
const roleRejections=new Set(['FIELD_MISSING','FIELD_NOT_ARRAY','UNKNOWN_NODE','INVALID_ROLE','DUPLICATE_NODE','MISSING_NODE','UNKNOWN_SCOPE','DUPLICATE_SCOPE','INVALID_PLATFORM','ROW_INVALID','INVALID_PATH','PLATFORM_MISMATCH','DEFAULT_WITH_PROFILE']);
const roleNode=value=>typeof value==='string'&&/^[A-Za-z0-9:;_-]{1,160}$/.test(value);
const rolePath=value=>typeof value==='string'&&value.length<=240&&!value.split('/').includes('..')&&/^(?:(?:roles|patterns)\/[A-Za-z0-9_./-]+|references\/default|[A-Za-z0-9_][A-Za-z0-9_.-]*)\.md$/.test(value);
function roleRows(field,value){
 if(!Array.isArray(value))return [];
 return value.slice(0,1000).flatMap(row=>{
  if(field==='roles')return roleNode(row?.nodeId)&&typeof row.role==='string'&&/^(?:[a-z][a-z0-9_]{0,39})?$/.test(row.role)?[{nodeId:row.nodeId,role:row.role}]:[];
  if(field==='platforms')return roleNode(row?.scopeNodeId)&&['ab','abm','unknown'].includes(row.platform)?[{scopeNodeId:row.scopeNodeId,platform:row.platform}]:[];
  if(field==='resources')return roleNode(row?.scopeNodeId)&&Array.isArray(row.paths)&&row.paths.length<=64&&row.paths.every(rolePath)?[{scopeNodeId:row.scopeNodeId,paths:row.paths.slice(),...(isEditorialCount(row.pathCount)?{pathCount:row.pathCount}:{}),...(row.truncated===true?{truncated:true}:{})}]:[];
  return roleNode(row)?[row]:[];
 });
}
function readRoleAttempts(value){
 if(!Array.isArray(value))return [];
 return value.slice(-32).flatMap(attempt=>{
  if(!Number.isSafeInteger(attempt?.attempt)||attempt.attempt<1||!Array.isArray(attempt.scopeNodeIds))return [];
  const row={attempt:attempt.attempt,scopeNodeIds:attempt.scopeNodeIds.filter(roleNode).slice(0,1000),received:{}};
  for(const key of ['inputTexts','contextTexts','imageCount','rejectedCount'])if(isEditorialCount(attempt[key]))row[key]=attempt[key];
  if(['completed','failed'].includes(attempt.status))row.status=attempt.status;
  if(attempt.truncated===true)row.truncated=true;
  for(const field of roleFields){
   const item=attempt.received?.[field];
   if(!['missing','invalid','array'].includes(item?.state))continue;
   row.received[field]={state:item.state};
   if(item.state==='array'){
    if(isEditorialCount(item.count))row.received[field].count=item.count;
    row.received[field].rows=roleRows(field,item.rows);
    if(item.truncated===true)row.received[field].truncated=true;
   }
  }
  if(attempt.accepted){
   row.accepted={};row.acceptedCounts={};
   for(const field of roleFields.concat('missingRoleNodeIds')){
    row.accepted[field]=roleRows(field,attempt.accepted[field]);
    if(isEditorialCount(attempt.acceptedCounts?.[field]))row.acceptedCounts[field]=attempt.acceptedCounts[field];
   }
  }
  if(Array.isArray(attempt.rejected))row.rejected=attempt.rejected.slice(0,1000).flatMap(item=>{
   if(!roleFields.includes(item?.field)||!roleRejections.has(item.reason))return [];
   const rejection={field:item.field,reason:item.reason};
   if(Number.isSafeInteger(item.rowNumber)&&item.rowNumber>0)rejection.rowNumber=item.rowNumber;
   if(roleNode(item.nodeId))rejection.nodeId=item.nodeId;
   return [rejection];
  });
  return [row];
 });
}
function readFrameTextScopes(value){
 if(!Array.isArray(value))return [];
 return value.filter(row=>roleNode(row?.scopeNodeId)&&isEditorialCount(row.collected)&&isEditorialCount(row.included)).map(row=>({
  scopeNodeId:row.scopeNodeId,collected:row.collected,included:row.included,
  excludedNodeIds:Array.isArray(row.excludedNodeIds)?row.excludedNodeIds.filter(roleNode):[],
  uncertainGeometry:Array.isArray(row.uncertainGeometry)?row.uncertainGeometry.filter(item=>roleNode(item?.nodeId)&&['bounds-unavailable','bounds-invalid','bounds-read-failed'].includes(item.reason)).map(({nodeId,reason})=>({nodeId,reason})):[],
 }));
}

function readSpans(value,providerCalls=false){
 if(!Array.isArray(value))return [];
 return value.flatMap(item=>{
  if(!phases.has(item?.phase)||!['started','running','completed','failed','cancelled','stopped'].includes(item.status))return [];
  const row={phase:item.phase,status:item.status,scopeNodeIds:Array.isArray(item.scopeNodeIds)?item.scopeNodeIds.filter(roleNode):[]};
  for(const key of ['startedAt','finishedAt'])if(typeof item[key]==='string'&&item[key].length<=40&&Number.isFinite(Date.parse(item[key])))row[key]=item[key];
  for(const key of ['durationMs','index','attempt','inputChars','inputBytes','sharedPrefixChars'])if(isEditorialCount(item[key]))row[key]=item[key];
  if(providerCalls){
   if(providers.has(item.provider))row.provider=item.provider;
   if(typeof item.model==='string'&&modelId.test(item.model)&&!/^sk-/i.test(item.model))row.model=item.model;
   for(const key of ['inputTokens','cachedInputTokens','outputTokens'])row[key]=isEditorialCount(item[key])?item[key]:null;
   row.cost=Number.isFinite(item.cost)&&item.cost>=0?item.cost:null;
   if(row.cost!==null&&item.costSource==='provider')row.costSource='provider';
   if(['stop','length','content_filter','tool_calls','error','cancelled','other'].includes(item.finishReason))row.finishReason=item.finishReason;
   for(const key of ['choicePresent','contentPresent','refusalPresent'])if(typeof item[key]==='boolean')row[key]=item[key];
   if(safeCode(item.failure?.code))row.failure={code:item.failure.code,...(editorialFinalDiagnosticReasons.has(item.failure.reason)?{reason:item.failure.reason}:{})};
  }
  return [row];
 });
}
function editorialEnvelope(value,skillId){
 if(value?.schemaVersion!==schemaVersion||value.skillId!==skillId||
    !phases.has(value.phase)&&!statuses.has(value.status))return null;
 const out={schemaVersion,skillId};
 if(phases.has(value.phase))out.phase=value.phase;
 if(statuses.has(value.status))out.status=value.status;
 if(outcomes.has(value.outcome))out.outcome=value.outcome;
 if(skillId==='ux-writer-v2'){
  if(Array.isArray(value.spans))out.spans=readSpans(value.spans);
  if(Array.isArray(value.providerCalls))out.providerCalls=readSpans(value.providerCalls,true);
  if(isEditorialCount(value.totalScreens))out.totalScreens=value.totalScreens;
  if(Array.isArray(value.screens))out.screens=value.screens.flatMap(screen=>{
   if(!roleNode(screen?.scopeNodeId)||!['reading','analyzing','completed','unavailable','failed','cancelled'].includes(screen.status))return [];
   const row={scopeNodeId:screen.scopeNodeId,status:screen.status};
   for(const key of ['index','total','texts'])if(isEditorialCount(screen[key]))row[key]=screen[key];
   if(safeCode(screen.code))row.code=screen.code;
   return [row];
  });
 }
 for(const key of ['skillVersion','proxyVersion']){
  if(safeVersion(value[key]))out[key]=value[key];
 }
 if(typeof value.releaseId==='string'&&/^[a-f0-9]{64}$/.test(value.releaseId))out.releaseId=value.releaseId;
 if(typeof value.skillRevision==='string'&&/^[a-f0-9]{40}$/.test(value.skillRevision))out.skillRevision=value.skillRevision;
 if(skillId==='ux-writer-v2'&&typeof value.dataId==='string'&&/^[a-f0-9]{64}$/.test(value.dataId)&&
    value.scriptFile==='scripts/check.py'&&typeof value.scriptSha256==='string'&&/^[a-f0-9]{64}$/.test(value.scriptSha256)){
  out.dataId=value.dataId;out.scriptFile=value.scriptFile;out.scriptSha256=value.scriptSha256;
 }
 if(providers.has(value.provider)){
  out.provider=value.provider;
  if(typeof value.model==='string'&&modelId.test(value.model)&&!/^sk-/i.test(value.model))out.model=value.model;
 }
 if(Array.isArray(value.steps))out.steps=value.steps.slice(0,32).flatMap(step=>{
  if(!phases.has(step?.phase)||!stepStatuses.has(step.status))return [];
  const safeStep={phase:step.phase,status:step.status};
  if(safeCode(step.code))safeStep.code=step.code;
  return [safeStep];
 });
 if(Array.isArray(value.reasonCodes))out.reasonCodes=value.reasonCodes.slice(0,32).filter(code=>reasonCodes.has(code));
 if(skillId==='ux-writer-v2'&&Array.isArray(value.roleAttempts)){
  out.roleAttempts=readRoleAttempts(value.roleAttempts);
  if(isEditorialCount(value.roleAttemptsDropped))out.roleAttemptsDropped=value.roleAttemptsDropped;
 }
 if(skillId==='ux-writer-v2'&&Array.isArray(value.finalNodeBindings)){
  out.finalNodeBindings=value.finalNodeBindings.slice(-32).flatMap(item=>{
   if(!Array.isArray(item?.scopeNodeIds)||!['missing','invalid','array'].includes(item.responseState))return [];
   const row={scopeNodeIds:item.scopeNodeIds.filter(roleNode),responseState:item.responseState,rejected:[]};
   for(const key of ['inputNodeCount','receivedFindingCount','inScopeFindingCount','rejectedCount'])if(isEditorialCount(item[key]))row[key]=item[key];
   if(item.truncated===true)row.truncated=true;
   for(const entry of Array.isArray(item.rejected)?item.rejected.slice(0,1000):[]){
    if(!Number.isSafeInteger(entry?.findingNumber)||entry.findingNumber<1||!['not-in-current-screen-input','invalid-node-id-format'].includes(entry.reason))continue;
    const rejection={findingNumber:entry.findingNumber,reason:entry.reason};
    if(typeof entry.nodeId==='string'&&entry.nodeId.length<=2048&&/^I?\d+:\d+(?:;I?\d+:\d+)*$/.test(entry.nodeId))rejection.nodeId=entry.nodeId;
    row.rejected.push(rejection);
   }
   return [row];
  });
  if(isEditorialCount(value.finalNodeBindingsDropped))out.finalNodeBindingsDropped=value.finalNodeBindingsDropped;
 }
 const failure=value.failure;
 if(safeCode(failure?.code)){
  out.failure={code:failure.code};
  if(skillId==='text-reviewer'&&failure.code==='TEXT_REVIEWER_RESPONSE_INVALID'&&reviewerFailureReasons.has(failure.reason)){
   out.failure.reason=failure.reason;
  }
  if(skillId==='ux-writer-v2'&&failure.code==='UX_WRITER_RESPONSE_INVALID'){
   if(roleReasons.has(failure.reason))out.failure.reason=failure.reason;
   if(editorialFinalDiagnosticReasons.has(failure.reason)){
    out.failure.reason=failure.reason;
    if(rowReasons.has(failure.reason)&&Number.isSafeInteger(failure.rowNumber)&&failure.rowNumber>0)out.failure.rowNumber=failure.rowNumber;
    if(editorialFinalDiagnosticFields.has(failure.field))out.failure.field=failure.field;
   }
  }
 }
 return out;
}

function readEditorialRunDetails(run,skillId){
 const details={};
 const diagnostics=editorialEnvelope(run.editorialDiagnostics,skillId);
 if(diagnostics)details.editorialDiagnostics=diagnostics;
 else if(skillId==='ux-writer-v2'){
  const legacy=readEditorialDiagnostics(run.editorialDiagnostics);
  if(legacy.length)details.editorialDiagnostics=legacy;
 }
 if(safeVersion(run.skillVersion))details.skillVersion=run.skillVersion;
 if(typeof run.releaseId==='string'&&/^[a-f0-9]{64}$/.test(run.releaseId))details.releaseId=run.releaseId;
 const {attempts,completed,inputTexts}=run.editorialCheck??{};
 if(skillId==='ux-writer-v2'&&[attempts,completed,inputTexts].every(isEditorialCount)&&completed<=attempts){
  details.editorialCheck={attempts,completed,inputTexts};
 }
 return details;
}
function editorialTrace(id) {
 return createRunTrace({requestId:id,runId:id,kind:'texts',side:'ui'});
}

function safeTrace(trace) {
 if(!trace)return undefined;
 const {readCaptureFailure,readImageDiagnostic}=require('../../v3-audit/capture-failure');
 const event=value=>{
  const {sequence,event,elapsedMs,durationMs,stage,outcome,code}=value;
  const out={sequence,event,elapsedMs,durationMs,stage,outcome,code};
  if(['type-error','reference-error','range-error','syntax-error','runtime-error'].includes(value.reason))out.reason=value.reason;
  if(['audit-runtime','text-properties','text-context','text-facts','text-report','audit-report','component-audit','text-collection'].includes(value.callsite))out.callsite=value.callsite;
  if(event==='screen-image-unavailable')Object.assign(out,readImageDiagnostic(value)||{});
  if(event==='text-scopes')for(const key of ['rootCount','total'])if(Number.isSafeInteger(value[key])&&value[key]>=0)out[key]=value[key];
  return Object.assign(out,readCaptureFailure(value)||{});
 };
 return {side:trace.side,dropped:trace.dropped,firstFailure:trace.firstFailure?event(trace.firstFailure):null,
  events:trace.events.map(event)};
}

function newEditorialAttempt(requestId,phase) {
 const trace=editorialTrace(requestId);
 trace.add('run-start',{stage:phase});
 return {requestId,phase,status:'running',trace};
}

function updateEditorialAttempt(attempt,phase,status,error,errorCodes) {
 attempt.phase=phase;
 attempt.status=status;
 attempt.error=typeof error==='string'&&(Object.hasOwn(errorCodes,error)||safeCode(error))?error:undefined;
 attempt.trace.add(status==='running'?'stage':'run-terminal',{stage:phase.replaceAll('_','-'),outcome:status},status==='failed');
}

function editorialAttemptSnapshot(attempt) {
 const {requestId,phase,status,error,skillVersion,releaseId,editorialDiagnostics,editorialCheck,transport}=attempt;
 return {requestId,phase,status,error,skillVersion,releaseId,editorialDiagnostics,editorialCheck,transport};
}

function downloadEditorialDiagnostics(skill,latest) {
 const file=JSON.stringify({skill,lastAttempt:editorialAttemptSnapshot(latest),trace:safeTrace(latest.trace.snapshot())},null,2);
 const url=URL.createObjectURL(new Blob([file],{type:'application/json;charset=utf-8'}));
 const link=document.createElement('a');
 link.href=url;link.download=skill+'-diagnostics.json';link.click();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}

module.exports={readEditorialRunDetails,readReviewerInputFailure,newEditorialAttempt,updateEditorialAttempt,editorialAttemptSnapshot,downloadEditorialDiagnostics,safeTrace,readFrameTextScopes};
