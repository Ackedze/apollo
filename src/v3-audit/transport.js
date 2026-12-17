const VERSION='apollo.v3-audit-transport.v1',BRIDGE='apollo.v3-audit-bridge.v1';
const {validTextReplacements}=require('./text-review-model');
const id=value=>typeof value==='string'&&/^[a-zA-Z0-9:_-]{1,160}$/.test(value);
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.prototype.hasOwnProperty.call(value,key));
function dataRequest(message){
 const keys=['type','schemaVersion','requestId','ownerRequestId','operation'];
 return message?.schemaVersion===VERSION&&id(message.requestId)&&id(message.ownerRequestId)&&message.type==='v3-audit-data-request'&&
  (['manifest','compact-index','liquid-glass-migration'].includes(message.operation)?exact(message,keys):
   message.operation==='sha256'?exact(message,keys.concat('text'))&&typeof message.text==='string'&&message.text.length<=32*1024*1024:
   // Audits send their captured index ID. A standalone replacement has its own catalog.
   message.operation==='legacy-components'?exact(message,keys.concat('dataId'))&&(message.dataId===null||hash(message.dataId)):
   message.operation==='asset'&&exact(message,keys.concat('dataId','fileId'))&&hash(message.dataId)&&hash(message.fileId));
}
function command(message){
 if(!message||message.schemaVersion!==BRIDGE||!id(message.requestId))return false;
 const keys=['type','schemaVersion','requestId'];
 if(['v3-audit-cancel','v3-audit-invalidate'].includes(message.type))return exact(message,keys);
 if(message.type==='v3-audit-run')return (exact(message,keys.concat('kind','channel','pageType','shellAuditEnabled'))||
  message.kind==='texts'&&message.nativeScreenRead===true&&(exact(message,keys.concat('kind','channel','pageType','shellAuditEnabled','nativeScreenRead'))||
   message.perScreenCapture===true&&exact(message,keys.concat('kind','channel','pageType','shellAuditEnabled','nativeScreenRead','perScreenCapture'))))&&
  ['components','texts'].includes(message.kind)&&['Desktop','MobileWeb','iOS','Android'].includes(message.channel)&&typeof message.shellAuditEnabled==='boolean'&&(message.pageType===null||['form','details','data-list','landing','dashboard','other'].includes(message.pageType));
 if(!id(message.runId))return false;
 if(message.type==='v3-audit-verify')return exact(message,keys.concat('runId'));
 if(['v3-audit-read-screens','v3-audit-read-texts'].includes(message.type))return exact(message,keys.concat('runId','scopeIds'))&&
  (message.type!=='v3-audit-read-texts'||message.scopeIds?.length===1)&&
  Array.isArray(message.scopeIds)&&message.scopeIds.length>0&&new Set(message.scopeIds).size===message.scopeIds.length&&
  message.scopeIds.every(value=>typeof value==='string'&&/^[a-zA-Z0-9:;_-]{1,160}$/.test(value));
 if(message.type==='v3-audit-text-replace')return exact(message,keys.concat('runId','replacements'))&&validTextReplacements(message.replacements);
 const field=message.type==='v3-audit-focus'?'focusActionId':message.type==='v3-audit-action'?'actionId':null;
 return!!field&&exact(message,keys.concat('runId',field))&&id(message[field]);
}
function gradientStopKey(location) {
 return [location.textStart ?? '', location.textEnd ?? '', location.paintIndex, location.stopIndex ?? ''].join(':');
}
function readPaintFix(fix) {
 if (typeof fix?.nodeId !== 'string' || !['fill','stroke'].includes(fix.field)) return null;
 const paint = {nodeId:fix.nodeId,field:fix.field};
 if (fix.gradientStop === undefined) return paint;
 const stop = fix.gradientStop;
 const index = value => Number.isSafeInteger(value) && value >= 0;
 if (!stop || !index(stop.paintIndex) || !index(stop.stopIndex) ||
  !Number.isFinite(stop.position) || stop.position < 0 || stop.position > 1) return null;
 const gradientStop = {paintIndex:stop.paintIndex,stopIndex:stop.stopIndex,position:stop.position};
 if (stop.textStart !== undefined || stop.textEnd !== undefined) {
  if (fix.field !== 'fill' || !index(stop.textStart) || !index(stop.textEnd) || stop.textEnd <= stop.textStart) return null;
  gradientStop.textStart = stop.textStart;
  gradientStop.textEnd = stop.textEnd;
 }
 return Object.assign(paint, {gradientStop});
}
module.exports={VERSION,BRIDGE,id,hash,exact,dataRequest,command,gradientStopKey,readPaintFix};
