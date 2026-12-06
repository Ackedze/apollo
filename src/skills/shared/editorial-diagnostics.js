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
 'FINAL_VALIDATION_FAILED',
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
const phases=new Set(['queued','preflight','prepare','approval','role_assignment','primary_check','provider','validation','context_gate','completed']);
const statuses=new Set(['queued','running','awaiting_approval','analyzing','completed','failed','cancelled']);
const stepStatuses=new Set(['started','completed','failed','cancelled','stopped']);
const outcomes=new Set(['completed','complete','partial','draft','brief_insufficient','clarification_required','stopped','classic','fast_track_candidate']);
const providers=new Set(['codex','claude','openrouter','alfagen']);
const roleReasons=new Set(['role-assignment-count','role-assignment-entry','role-assignment-duplicate-node','role-assignment-missing-node']);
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
]);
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

function editorialEnvelope(value,skillId){
 if(value?.schemaVersion!==schemaVersion||value.skillId!==skillId||
    !phases.has(value.phase)&&!statuses.has(value.status))return null;
 const out={schemaVersion,skillId};
 if(phases.has(value.phase))out.phase=value.phase;
 if(statuses.has(value.status))out.status=value.status;
 if(outcomes.has(value.outcome))out.outcome=value.outcome;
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
 const event=({sequence,event,elapsedMs,durationMs,stage,outcome,code})=>({sequence,event,elapsedMs,durationMs,stage,outcome,code});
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

module.exports={readEditorialRunDetails,newEditorialAttempt,updateEditorialAttempt,editorialAttemptSnapshot,downloadEditorialDiagnostics,safeTrace};
