'use strict';
const {readFailureReason}=require('../document-audit/protocol');
const failures=new WeakMap();
const operations=new Set(['collect-original','find-nodes','observe-query','read-id','read-type','read-parent','read-name','read-visible','read-opacity','read-width','read-characters','read-absolute-transform','read-main-component','resolve-text-node','enrich-text','read-text-path','read-component-path','read-component-identity','describe-scope','build-text-report','capture-screen-images','select-section-screens','observe-screen-node']);
const names=new Set(['Error','TypeError','ReferenceError','RangeError','SyntaxError','AbortError']);
const reasons=new Set(['access-denied','not-found-or-unpublished','timeout','network','invalid-response','cancelled','unavailable','missing-value','stack-overflow','type-error','reference-error','range-error','syntax-error','runtime-error','source-changed']);
function property(value,key){try{return value?.[key];}catch{return undefined;}}
function exceptionReason(error){
 const message=property(error,'message');
 if(message==='AUDIT_SOURCE_CHANGED')return 'source-changed';
 const known=readFailureReason({message,code:property(error,'code')});
 if(known!=='unknown')return known;
 if(typeof message==='string'){
  if(/has been removed|node.*removed/i.test(message))return 'not-found-or-unpublished';
  if(/cannot read.*(?:undefined|null)|undefined is not an object|null is not an object/i.test(message))return 'missing-value';
  if(/maximum call stack|stack overflow/i.test(message))return 'stack-overflow';
 }
 const name=property(error,'name');
 return names.has(name)&&({TypeError:'type-error',ReferenceError:'reference-error',RangeError:'range-error',SyntaxError:'syntax-error'})[name]||'runtime-error';
}
// Reuse this allowlist at the native boundary and in both downloaded JSON formats.
function readCaptureFailure(value){
 if(!value||!operations.has(value.operation)||!reasons.has(value.reason)||!names.has(value.exceptionName)||!['exception','last-read'].includes(value.context))return null;
 return {operation:value.operation,nodeId:typeof value.nodeId==='string'&&/^[A-Za-z0-9_:;-]{1,200}$/.test(value.nodeId)?value.nodeId:null,
  reason:value.reason,exceptionName:value.exceptionName,context:value.context};
}
function captureFailureDetails(error){return error&&(typeof error==='object'||typeof error==='function')?failures.get(error):undefined;}
function createCaptureDiagnostics(measurements){
 let last={operation:'collect-original',nodeId:null};
 function mark(operation,nodeId){last={operation,nodeId};return last;}
 function failure(error,at,context){
  if(captureFailureDetails(error))return error;
  const name=property(error,'name'),message=property(error,'message');
  const detail=readCaptureFailure(Object.assign({},at,{reason:exceptionReason(error),exceptionName:names.has(name)?name:'Error',context}));
  if(!detail)return error;
  // Do not mutate native errors or reuse their diagnostic context across runs.
  const constructors={Error,TypeError,ReferenceError,RangeError,SyntaxError};
  const Constructor=Object.prototype.hasOwnProperty.call(constructors,detail.exceptionName)?constructors[detail.exceptionName]:Error;
  const wrapped=new Constructor(typeof message==='string'?message:'NATIVE_CAPTURE_EXCEPTION');wrapped.name=detail.exceptionName;
  const code=property(error,'code');if(typeof code==='string')wrapped.code=code;
  failures.set(wrapped,detail);return wrapped;
 }
 return {
  read(operation,nodeId,work){const at=mark(operation,nodeId);try{return work();}catch(error){throw failure(error,at,'exception');}},
  async readAsync(operation,nodeId,work){
   const at=mark(operation,nodeId),started=Date.now();
   try{return await work();}catch(error){throw failure(error,at,'exception');}
   finally{if(measurements){
    const row=measurements[operation]??={count:0,totalMs:0,maxMs:0};const duration=Math.max(0,Date.now()-started);
    row.count++;row.totalMs+=duration;if(duration>=row.maxMs){row.maxMs=duration;row.nodeId=nodeId;}
   }}
  },
  fail(error){return failure(error,last,'last-read');},
 };
}
const imageMessages=new Map([
 ['Экспорт этого экрана недоступен.','export-unavailable'],['Figma вернула пустое изображение.','empty-png'],
 ['Figma вернула некорректный PNG.','invalid-png'],['Сторона снимка превышает 1600 пикселей.','side-limit'],
 ['Снимок превышает 2 МиБ.','size-limit'],['Экспорт снимка не завершился вовремя.','export-timeout'],
 ['Figma не вернула снимок экрана.','export-failed'],['Достигнут общий лимит размера снимков.','total-size-limit'],
]);
const imageReasons=new Set(Array.from(imageMessages.values()).concat(['image-unavailable','proof-unavailable','transform-unavailable']));
const nodeId=value=>typeof value==='string'&&/^[A-Za-z0-9_:;-]{1,200}$/.test(value);
function imageFailureReason(message){return imageMessages.get(message)||'image-unavailable';}
function readTextReadDiagnostic(value){
 if(!value||!nodeId(value.scopeNodeId))return null;
 const out={scopeNodeId:value.scopeNodeId,timings:{}};
 const count=n=>Number.isSafeInteger(n)&&n>=0;
 for(const key of ['preparationMs','initialNotificationsMs','verificationMs','resultPreparationMs','nativeOperationMs'])if(count(value[key]))out[key]=value[key];
 for(const key of ['dataRequestMs','originalCollectionMs','componentContextMs','totalCaptureMs'])if(count(value.timings?.[key]))out.timings[key]=value.timings[key];
 if(value.timings?.operations){
  out.timings.operations={};
  for(const [key,row]of Object.entries(value.timings.operations))if(operations.has(key)&&['count','totalMs','maxMs'].every(field=>count(row?.[field])))
   out.timings.operations[key]={count:row.count,totalMs:row.totalMs,maxMs:row.maxMs,nodeId:nodeId(row.nodeId)?row.nodeId:null};
 }
 const failure=readCaptureFailure(value.failure);if(failure)out.failure=failure;
 return out;
}
function readImageDiagnostic(value){
 if(!value||!nodeId(value.scopeNodeId)||!['image-proof','image-export'].includes(value.operation)||!imageReasons.has(value.reason))return null;
 const result={scopeNodeId:value.scopeNodeId,operation:value.operation,reason:value.reason};
 if(nodeId(value.nodeId))result.nodeId=value.nodeId;
 if(names.has(value.exceptionName)&&reasons.has(value.exceptionReason)){
  result.exceptionName=value.exceptionName;result.exceptionReason=value.exceptionReason;
 }
 return result;
}
module.exports={createCaptureDiagnostics,captureFailureDetails,readCaptureFailure,readImageDiagnostic,imageFailureReason,readTextReadDiagnostic};
