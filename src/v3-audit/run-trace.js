'use strict';
const {id}=require('./transport');
const {readComponentTimings}=require('./component-timings');
const {readCaptureFailure,readImageDiagnostic}=require('./capture-failure');
const VERSION='apollo.v3-audit-trace.v1',MAX_EVENTS=64,MAX_SESSIONS=4;
const word=v=>typeof v==='string'&&/^[a-z][-a-z]{0,79}$/.test(v);
const count=v=>Number.isSafeInteger(v)&&v>=0;
function event(value){
 if(!value||!word(value.event)||!count(value.sequence)||!Number.isFinite(value.elapsedMs)||value.elapsedMs<0)return null;
 const out={sequence:value.sequence,elapsedMs:value.elapsedMs,event:value.event};
 if(value.event==='operation-phase-end'&&Number.isFinite(value.durationMs)&&value.durationMs>=0)out.durationMs=value.durationMs;
 for(const key of ['stage','reason','outcome','resource','callsite'])if(word(value[key]))out[key]=value[key];
 if(typeof value.code==='string'&&/^AUDIT_[A-Z_]{1,80}$/.test(value.code))out.code=value.code;
 for(const key of ['nodeId','dataRequestId'])if(typeof value[key]==='string')out[key]=value[key].slice(0,200);
 const failure=readCaptureFailure(value);if(failure)Object.assign(out,failure);
 if(value.event==='screen-image-unavailable'){const image=readImageDiagnostic(value);if(image)Object.assign(out,image);}
 if(value.event==='component-swap-selection'){
  const layerId=id=>typeof id==='string'&&id.length<=200&&/^(?:I)?\d+:\d+(?:;\d+:\d+)*$/.test(id);
  if(layerId(value.pageId))out.pageId=value.pageId;
  if(Array.isArray(value.nodeIds))out.nodeIds=value.nodeIds.slice(0,32).filter(layerId);
 }
 for(const key of ['dataId','assetId'])if(typeof value[key]==='string'&&/^[a-f0-9]{64}$/.test(value[key]))out[key]=value[key];
 for(const key of ['serial','previousSerial','pending','checked','total','totalChanges','round','rootCount','revision','capturedRevision'])if(count(value[key]))out[key]=value[key];
 for(const key of ['pageChanged','fileChanged','revisionChanged','invalidated','mutationStarted'])if(typeof value[key]==='boolean')out[key]=value[key];
 if(Array.isArray(value.fields))out.fields=value.fields.slice(0,32).filter(v=>typeof v==='string').map(v=>v.slice(0,80));
 if(value.event.startsWith('component-swap-')&&Array.isArray(value.properties)&&value.properties.length){
  out.properties=value.properties.slice(0,8).filter(item=>typeof item?.name==='string'&&
   ['BOOLEAN','TEXT','INSTANCE_SWAP','VARIANT','SLOT'].includes(item.type)&&
   ['ambiguous-property','missing-property','binding-changed','value-changed'].includes(item.reason))
   .map(item=>({name:item.name.replace(/[\u0000-\u001f\u007f]/g,'').slice(0,80),type:item.type,reason:item.reason}));
 }

 if(Array.isArray(value.changes))out.changes=value.changes.slice(0,8).map(v=>{
  const item={};if(typeof v?.id==='string')item.id=v.id.slice(0,200);
  if(['PROPERTY_CHANGE','CREATE','DELETE'].includes(v?.type))item.type=v.type;
  const fields=Array.isArray(v?.fields)?v.fields:v?.properties;
  if(Array.isArray(fields))item.fields=fields.slice(0,32).filter(x=>typeof x==='string').map(x=>x.slice(0,80));return item;
 });
 return out;
}
// Only this technical allowlist crosses the native/UI boundary or enters an export.
function readTrace(value){
 if(!value||value.schemaVersion!==VERSION||!id(value.requestId)||!id(value.runId)||!['components','texts'].includes(value.kind)||!['native','ui'].includes(value.side)||!Array.isArray(value.events))return null;
 const events=value.events.slice(-MAX_EVENTS).map(event).filter(Boolean);
 const out={schemaVersion:VERSION,requestId:value.requestId,runId:value.runId,kind:value.kind,side:value.side,
  dropped:(count(value.dropped)?value.dropped:0)+Math.max(0,value.events.length-MAX_EVENTS),firstFailure:event(value.firstFailure),events};
 if(typeof value.pluginVersion==='string'&&/^[a-zA-Z0-9._-]{1,80}$/.test(value.pluginVersion))out.pluginVersion=value.pluginVersion;
 if(value.side==='native'&&typeof value.pluginBuildId==='string'&&/^[a-f0-9]{64}$/.test(value.pluginBuildId))out.pluginBuildId=value.pluginBuildId;
 if(value.side==='native'&&value.kind==='components'){
  const timings=readComponentTimings(value.componentTimings);if(timings)out.componentTimings=timings;
 }
 return out;
}
function createRunTrace(context,now=()=>typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now()){
 const started=now(),events=[];let sequence=0,dropped=0,elapsedMs=0,firstFailure=null;
 const ms=value=>Math.round(Math.max(0,value)*1000)/1000;
 function add(name,details={},failed=false){
  elapsedMs=Math.max(elapsedMs,ms(now()-started));
  const item=event(Object.assign({},details,{event:name,sequence:++sequence,elapsedMs}));if(!item)return;
  if(failed&&!firstFailure)firstFailure=item;
  if(events.length===MAX_EVENTS){events.shift();dropped++;}events.push(item);
 }
 return{
  add,
  startPhase(stage){
   add('operation-phase-start',{stage});
   const phaseStarted=now();
   return outcome=>add('operation-phase-end',{stage,outcome,durationMs:ms(now()-phaseStarted)});
  },
  snapshot(){return readTrace(Object.assign({},context,{schemaVersion:VERSION,dropped,firstFailure,events}));},
 };
}
module.exports={createRunTrace,readTrace,MAX_EVENTS,MAX_SESSIONS};
