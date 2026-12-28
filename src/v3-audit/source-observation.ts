import type {VerifiedComponentSwap} from './actions/findingAction';
import type {ComponentExclusion} from './embedded-data';
import {createCooperativeYield,designTraversalBudget,forEachWithConcurrency} from './utils/promisePool';
import {getDetachedLibraryComponentKey} from './services/detachedComponentSource';
const {nodeEvidence}=require('../document-audit/notification-proof');
const {readFailureReason}=require('../document-audit/protocol');
const MAX_CAPTURE_NOTIFICATION_CHANGES=512;
const swapTopologyFields=new Set(['id','type','parent','removed','children']);
type Observation={node:BaseNode;value:string|null;fields:Set<string>;identity:string|null;main:ComponentNode|null;mainCaptured?:boolean;mainReadIssue?:string;children?:readonly SceneNode[];childNames?:readonly string[];visible?:boolean;text?:string;unreadableField?:string;optionalUnreadable?:string[];visibilityOnly?:boolean};
type Impact=Map<string,ReadonlySet<string>|null>;
const contextFields=['id','type','removed','parent','visible','explicitVariableModes','resolvedVariableModes','componentProperties','variantProperties','key','remote','detachedInfo','mainComponent'];
type ObservationChange={reason:string;nodeId:string;fields:string[]};
type ModeReport=(details:{nodeId:string;reason:string;outcome:'kept'|'blocked';total:number;checked:number})=>void;
const explicitModeContext=contextFields.filter(field=>field!=='resolvedVariableModes');
const typographyFields=explicitModeContext.concat([
 'textStyleId','characters','fontName','fontSize','fontWeight','lineHeight','letterSpacing','openTypeFeatures',
 'textCase','textDecoration','textAlignHorizontal','textAlignVertical','textAutoResize','textTruncation','maxLines',
 'paragraphSpacing','paragraphIndent','listSpacing','hangingPunctuation','hangingList','typographyBindings',
 'componentPropertyReferences','typographySegments',
]);
// Known bindings that do not control text or its visibility.
const nonTypographyBindings=new Set([
 'fills','textRangeFills','strokes','effects','layoutGrids','opacity',
 'width','height','minWidth','minHeight','maxWidth','maxHeight','itemSpacing','counterAxisSpacing',
 'paddingTop','paddingRight','paddingBottom','paddingLeft','gridRowGap','gridColumnGap',
 'cornerRadius','topLeftRadius','topRightRadius','bottomLeftRadius','bottomRightRadius',
 'strokeWeight','strokeTopWeight','strokeRightWeight','strokeBottomWeight','strokeLeftWeight',
]);
function notificationField(field:string){
 // Figma's NodeChangeProperty spells the top stroke without the first "r".
 // The snapshot and all value comparisons use the actual node property.
 return field==='stokeTopWeight'?'strokeTopWeight':field;
}
function observedFieldName(field:string){
 if(field==='typographyBindings')return 'boundVariables';
 if(field==='typographySegments')return 'textSegments';
 return field;
}
function bindingEvidence(value:any,field:string):unknown{
 if(field==='typographyBindings'){
  const bindings=value.boundVariables;
  if(!bindings||typeof bindings!=='object'||Array.isArray(bindings))return bindings;
  return Object.fromEntries(Object.entries(bindings).filter(([name])=>!nonTypographyBindings.has(name)));
 }
 if(field!=='typographySegments'||!Array.isArray(value.textSegments))return value[observedFieldName(field)];
 const ranges:{start:number;end:number;format:string}[]=[];
 for(const segment of value.textSegments){
  if(!segment||!Number.isSafeInteger(segment.start)||!Number.isSafeInteger(segment.end))return value.textSegments;
  const format=JSON.stringify(Object.entries(segment).filter(([name])=>!['start','end','characters','fills'].includes(name)));
  const last=ranges[ranges.length-1];
  if(last&&last.end===segment.start&&last.format===format)last.end=segment.end;
  else ranges.push({start:segment.start,end:segment.end,format});
 }
 return ranges;
}
function isModeMap(value:unknown):value is Record<string,string>{
 return !!value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.entries(value).every(([id,mode])=>id&&id!=='$state'&&typeof mode==='string'&&mode.length>0);
}
function variableAliasId(value:VariableValue|undefined){
 return value&&typeof value==='object'&&'type'in value&&value.type==='VARIABLE_ALIAS'&&typeof value.id==='string'?value.id:null;
}
async function provesPaintModeAdditions(variable:Variable,modes:Record<string,string>,remaining:Set<string>,guard:()=>void){
 const seen=new Set<string>();
 let current=variable;
 for(let depth=0;depth<8;depth++){
  if(!current.id||seen.has(current.id)||!current.variableCollectionId)return false;
  seen.add(current.id);
  const mode=modes[current.variableCollectionId];
  let values:Variable['valuesByMode'];
  try{values=current.valuesByMode;}catch{return false;}
  if(!mode||!values||!Object.prototype.hasOwnProperty.call(values,mode))return false;
  remaining.delete(current.variableCollectionId);
  const value=values[mode],aliasId=variableAliasId(value);
  if(!aliasId)return !remaining.size&&!!value&&typeof value==='object'&&
   'r'in value&&[value.r,value.g,value.b].every(Number.isFinite);
  if(seen.has(aliasId)||typeof figma.variables.getVariableByIdAsync!=='function')return false;
  guard();
  let alias:Variable|null;
  try{alias=await figma.variables.getVariableByIdAsync(aliasId);}catch{return false;}
  guard();
  if(alias?.id!==aliasId||alias.resolvedType!=='COLOR')return false;
  current=alias;
 }
 return false;
}
export function actionSourceChanged(change?:ObservationChange){
 const actionChange=change&&{
  reason:change.reason,nodeId:change.nodeId.slice(0,200),fields:change.fields.slice(0,32).map(field=>field.slice(0,80)),
 };
 return Object.assign(Error('AUDIT_ACTION_SOURCE_CHANGED'),{actionChange});
}
export type AuditSceneSnapshot={
 getChildren(node:SceneNode):readonly SceneNode[];
 getChildNames(node:SceneNode):readonly string[];
 isVisible(node:SceneNode):boolean;
 getText(node:TextNode):string;
 getMainComponent(node:InstanceNode,readMain?:(node:InstanceNode)=>Promise<ComponentNode|null>):Promise<ComponentNode|null>;
 getMainComponentReadIssue?(nodeId:string):string|undefined;
 assertTextCurrent?(guard:()=>void,verifyCollectedRead?:boolean):void;
 observeTextQuery?(root:SceneNode,predicate:(node:SceneNode)=>boolean,matches:readonly SceneNode[]):void;
 observeTextRead?(node:TextNode,root:SceneNode,read:{layer:string;text:string;x:number;y:number;opacity:number}):void;
 shouldSkipShared?(node:SceneNode):Promise<boolean>;
 prepareNodes?(nodes:readonly SceneNode[]):Promise<void>;
};

/** Notifications are redundant only after their native facts and instance ancestry agree. */
export function createV3SourceObservation(kind:'components'|'texts'='components',componentSwap?:VerifiedComponentSwap){
 const textOnly=kind==='texts',textRoots=new Set<string>();
 const nodes=new Map<string,Observation>();let ready=false,diagnostic:any=null;const queued:NodeChangeEvent[]=[];
 let inlineTexts=false,textGuard=()=>{};
 const textQueries:Array<{root:SceneNode&ChildrenMixin;predicate:(node:SceneNode)=>boolean;ids:string[]}>=[];
 const textReads=new Map<string,{node:TextNode;root:SceneNode;read:{layer:string;text:string;x:number;y:number;opacity:number}}>();
 const excluded=new Set<string>();
 let excludedCoreHelpers=false;
 function excludeByKey(node:SceneNode,key:string|null|undefined,exclude:ComponentExclusion){
  const reason=key&&exclude(key);
  if(reason==='core-helpers')excludedCoreHelpers=true;
  if(reason)excluded.add(node.id);
  return excluded.has(node.id);
 }
 function requireIncludedRoots(included:SceneNode[],roots:SceneNode[]){
  if(!included.length&&roots.length)throw Error(excludedCoreHelpers?'AUDIT_CORE_HELPERS_SCOPE_EXCLUDED':'AUDIT_SHARED_SCOPE_EXCLUDED');
 }
 const hidden=new Set<string>();
 const rootIds=new Set<string>();
 let traversalCapture=false;
 let queuedChangeCount=0,captureNotificationsOverflow=false;
 const ownPaintChanges=new Map<string,Set<string>>();
 function refuse(reason:string,nodeId?:string,fields:string[]=[]){if(!diagnostic)diagnostic={reason,nodeId:nodeId?.slice(0,200),fields:fields.slice(0,32).map(field=>String(field).slice(0,80))};return false;}
 function textEvidence(node:BaseNode,reading:(field:string)=>void,optionalUnreadable:(field:string)=>void,omitted?:readonly string[],visibilityOnly=false):Record<string,unknown>{
  const value:Record<string,unknown>={};
  function field(name:string,get:()=>unknown){reading(name);value[name]=get();}
  function optional(name:string,get:()=>unknown){
   if(omitted?.includes(name))return;
   try{field(name,get);}catch{optionalUnreadable(name);}
  }
  field('id',()=>node.id);field('type',()=>node.type);field('name',()=>node.name);
  field('removed',()=>!!node.removed);field('parent',()=>node.parent?.id??null);
  if(value.removed||value.type==='PAGE'||value.type==='DOCUMENT')return value;
  if('visible'in node)field('visible',()=>node.visible);
  if('opacity'in node)field('opacity',()=>node.opacity);
  if('width'in node&&textRoots.has(value.id as string))field('width',()=>node.width);
  if(visibilityOnly)return value;
  if('absoluteBoundingBox'in node&&(node.type==='TEXT'||textRoots.has(value.id as string)))optional('absoluteBoundingBox',()=>node.absoluteBoundingBox);
  if('children'in node)field('children',()=>Array.from<BaseNode,string>(node.children,child=>child.id));
  if(node.type==='TEXT'){
   field('characters',()=>node.characters);
   // These fields describe how a write propagates, not what the collector read.
   optional('autoRename',()=>node.autoRename);
   optional('componentPropertyReferences',()=>node.componentPropertyReferences);
  }
  // The original collector can read text without instance write metadata.
  if(node.type==='INSTANCE')optional('componentProperties',()=>Object.entries(node.componentProperties).sort(([a],[b])=>a.localeCompare(b)).map(([key,property])=>[key,String(property.value)]));
  if(node.type==='COMPONENT'){
   field('key',()=>node.key);
   field('variantProperties',()=>Object.entries(node.variantProperties??{}).sort(([a],[b])=>a.localeCompare(b)));
  }
  return value;
 }
 function read(node:BaseNode,children?:readonly SceneNode[],omitted?:readonly string[],visibilityOnly=false){
  let unreadableField:string|undefined,optionalUnreadable:string[]|undefined;
  try{
   const value=textOnly?textEvidence(node,field=>{unreadableField=field;},field=>{(optionalUnreadable??=[]).push(field);},omitted,visibilityOnly):nodeEvidence(node,children);
   unreadableField=undefined;
   return {value:JSON.stringify(value),fields:new Set<string>(Object.keys(value)),optionalUnreadable,
    visible:typeof value.visible==='boolean'?value.visible:undefined,text:typeof value.characters==='string'?value.characters:undefined};
  }catch{return {value:null,fields:new Set<string>(),unreadableField};}
 }
 function childNames(node:BaseNode):readonly string[]{
  if(node.type==='PAGE'||node.type==='DOCUMENT'||!('children' in node))return [];
  return node.children.map(child=>child.name);
 }
 function readObservation(record:Observation){
  const latest=read(record.node,undefined,record.optionalUnreadable,record.visibilityOnly);
  if(record.value!==null&&latest.value!==null&&latest.optionalUnreadable?.length){
   const baseline=JSON.parse(record.value);
   for(const field of latest.optionalUnreadable){delete baseline[field];record.fields.delete(field);}
   record.value=JSON.stringify(baseline);
   record.optionalUnreadable=(record.optionalUnreadable??[]).concat(latest.optionalUnreadable);
  }
  return latest;
 }
 function observationChange(record:Observation,fields:readonly string[]|null=null):ObservationChange|null{
  const nodeId=record.node.id,latest=readObservation(record),current=latest.value;
  if(record.value===null||current===null){
   const field=record.unreadableField??latest.unreadableField;
   return {reason:'node-unreadable',nodeId,fields:field?[field]:[]};
  }
  if(current!==record.value){
   const before=JSON.parse(record.value),after=JSON.parse(current);
   const keys=fields??Array.from(new Set(Object.keys(before).concat(Object.keys(after))));
   const changed=keys.filter(field=>JSON.stringify(bindingEvidence(before,field))!==JSON.stringify(bindingEvidence(after,field))).map(observedFieldName);
   if(!fields||changed.length)return {reason:'observed-facts-changed',nodeId,fields:changed};
  }
  if(fields||!record.childNames)return null;
  try{
   const names=childNames(record.node),captured=record.childNames;
   if(names.length===captured.length&&names.every((name,index)=>name===captured[index]))return null;
   return {reason:'observed-facts-changed',nodeId,fields:['childNames']};
  }catch{return {reason:'node-unreadable',nodeId,fields:['childNames']};}
 }
 function stable(record:Observation){
  const change=observationChange(record);
  return change?refuse(change.reason,change.nodeId,change.fields):true;
 }
 function inspectMainComponent(main:ComponentNode|null,requireKey=false):{instance:{main:ComponentNode;identity:string}|null;issue?:string}{
  try{
   if(!main)return {instance:null,issue:'Figma вернула пустой ответ при чтении основного компонента.'};
   if(main.removed)return {instance:null,issue:'Основной компонент помечен в Figma как удалённый.'};
   const key=main.key;
   if(typeof key!=='string'||(requireKey&&!key.trim()))return {instance:null,issue:'У основного компонента Figma отсутствует ключ.'};
   if(!main.id||typeof main.remote!=='boolean')return {instance:null,issue:'Figma вернула неполные сведения об основном компоненте.'};
   const ancestry=[];let parent=main.parent;const seen=new Set<string>();
   while(parent&&!seen.has(parent.id)){seen.add(parent.id);ancestry.push({id:parent.id,type:parent.type,name:parent.name,key:'key'in parent?parent.key:null,remote:'remote'in parent?parent.remote:null});parent=parent.parent;}
   return {instance:{main,identity:JSON.stringify({id:main.id,key,name:main.name,type:main.type,remote:main.remote,ancestry})}};
  }catch(error){
   return {instance:null,issue:`Не удалось прочитать свойства основного компонента Figma (${readFailureReason(error)}).`};
  }
 }
 async function readInstance(node:InstanceNode){
  try{return inspectMainComponent(await node.getMainComponentAsync()).instance;}catch{return null;}
 }
 function observeTextNode(node:BaseNode,hiddenBoundary=false){
  for(let current:BaseNode|null=node;current;current=current.parent){
   textGuard();
   const visibilityOnly=hiddenBoundary&&current===node;
   if(!nodes.has(current.id))nodes.set(current.id,Object.assign({node:current,identity:null,main:null,visibilityOnly},read(current,undefined,undefined,visibilityOnly)));
  }
 }
 function assertTextQueries(guard:()=>void){
  for(const query of textQueries){
   guard();let ids:string[];
   try{ids=query.root.findAll(query.predicate).map(node=>node.id);}
   catch{refuse('node-unreadable',query.root.id,['textQuery']);throw Error('AUDIT_SOURCE_CHANGED');}
   if(ids.length!==query.ids.length||ids.some((id,index)=>id!==query.ids[index])){
    refuse('observed-facts-changed',query.root.id,['textQuery']);throw Error('AUDIT_SOURCE_CHANGED');
   }
  }
 }
 function assertTextRead(item:{node:TextNode;root:SceneNode;read:{layer:string;text:string;x:number;y:number;opacity:number}}){
  const {node,root,read:collected}=item,record=nodes.get(node.id),value=record?.value&&JSON.parse(record.value);
  let opacity=1,parent:BaseNode|null=node;
  for(;parent;parent=parent.parent){
   if('visible'in parent&&parent.visible===false)break;
   if('opacity'in parent&&typeof parent.opacity==='number')opacity*=parent.opacity;
   if(parent.id===root.id)break;
  }
  const fields:string[]=[];
  if(!value||value.characters!==collected.text)fields.push('characters');
  if(!value||value.name!==collected.layer)fields.push('name');
  if(!parent||parent.id!==root.id||'visible'in parent&&parent.visible===false)fields.push('visible');
  if(Math.round(opacity*100)/100!==collected.opacity)fields.push('opacity');
  if(Math.round(node.absoluteTransform[0][2]-root.absoluteTransform[0][2])!==collected.x||
    Math.round(node.absoluteTransform[1][2]-root.absoluteTransform[1][2])!==collected.y)fields.push('absoluteTransform');
  if(fields.length){refuse('observed-facts-changed',node.id,fields);throw Error('AUDIT_SOURCE_CHANGED');}
 }
 function assertNodeCurrent(id:string){
  const record=nodes.get(id);
  if(!record||!stable(record))throw Error('AUDIT_SOURCE_CHANGED');
 }
 function overridesOutsidePaint(value:unknown,nodeId:string,paint:string,style:string){
  if(!Array.isArray(value))return null;
  const rows=new Map<string,string[]>();
  for(const row of value){
   if(!row||typeof row.id!=='string'||!row.id||Object.keys(row).length!==2||rows.has(row.id))return null;
   const fields=row.overriddenFields;
   if(!Array.isArray(fields)||!fields.length||fields.some(field=>typeof field!=='string'||!field)||new Set(fields).size!==fields.length)return null;
   const retained=row.id===nodeId
    ? fields.filter(field=>field!==paint&&field!==style&&field!=='boundVariables')
    : fields.slice();
   rows.set(row.id,retained.sort());
  }
  return JSON.stringify(Array.from(rows).filter(([,fields])=>fields.length).sort(([a],[b])=>a.localeCompare(b)));
 }
 async function recordPaintChange(id:string,field:'fill'|'stroke',preimage:string|undefined,gradientStop:boolean,variable:Variable,guard:()=>void){
  const record=nodes.get(id),current=record&&read(record.node);
  if(!record?.value||!current?.value)throw Error('AUDIT_SOURCE_CHANGED');
  const paint=field==='fill'?'fills':'strokes';
  const style=field==='fill'?'fillStyleId':'strokeStyleId';
  const fields=new Set([paint,style,'boundVariables']);
  if(field==='fill'&&record.node.type==='TEXT')fields.add('textSegments');
  const before=JSON.parse(preimage??record.value),after=JSON.parse(current.value);
  const variableCollectionId=variable.variableCollectionId;
  const hasCollection=typeof variableCollectionId==='string'&&variableCollectionId;
  const beforeModes=before.resolvedVariableModes,afterModes=after.resolvedVariableModes;
  // A binding can expose effective modes for its own collection and active aliases.
  if(hasCollection&&isModeMap(beforeModes)&&isModeMap(afterModes)&&
   Object.entries(beforeModes).every(([key,mode])=>afterModes[key]===mode)){
   const added=new Set(Object.keys(afterModes).filter(key=>!Object.prototype.hasOwnProperty.call(beforeModes,key)));
   if(added.size===1&&added.has(variableCollectionId))fields.add('resolvedVariableModes');
   else if(added.size){
    const proven=await provesPaintModeAdditions(variable,afterModes,added,guard);guard();
    const change=observationChange(Object.assign({},record,{value:current.value,childNames:undefined}));
    if(change){refuse(change.reason,change.nodeId,change.fields);throw Error('AUDIT_SOURCE_CHANGED');}
    if(proven)fields.add('resolvedVariableModes');
   }
  }
  if(preimage&&hasCollection&&record.node.type==='INSTANCE'&&JSON.stringify(before.overrides)!==JSON.stringify(after.overrides)){
   // Figma records the write in the instance's direct overrides.
   const remaining=overridesOutsidePaint(after.overrides,id,paint,style);
   if(remaining!==null&&remaining===overridesOutsidePaint(before.overrides,id,paint,style)&&
    remaining===overridesOutsidePaint(JSON.parse(record.value).overrides,id,paint,style)){
    fields.add('overrides');
   }
  }
  const paintBindingFields=new Set([paint]);
  if(gradientStop&&field==='fill'&&record.node.type==='TEXT')paintBindingFields.add('textRangeFills');
  const otherBindings=(value:Record<string,unknown>|null)=>Object.entries(value||{}).filter(([key])=>!paintBindingFields.has(key));
  const changed=Array.from(new Set(Object.keys(before).concat(Object.keys(after)))).filter(key=>
   !fields.has(key)&&JSON.stringify(before[key])!==JSON.stringify(after[key]));
  if(JSON.stringify(otherBindings(before.boundVariables))!==JSON.stringify(otherBindings(after.boundVariables)))changed.push('boundVariables');
  if(changed.length){
   refuse('observed-facts-changed',id,changed);
   throw Error('AUDIT_SOURCE_CHANGED');
  }
  if(preimage){
   // Advance the snapshot only for the property Apollo wrote.
   const previous=JSON.parse(record.value);
   for(const key of fields)if(key!=='boundVariables'){
    if(Object.prototype.hasOwnProperty.call(after,key))previous[key]=after[key];
    else delete previous[key];
   }
   if(after.boundVariables&&typeof after.boundVariables==='object'){
    previous.boundVariables=Object.assign({},previous.boundVariables);
    for(const key of paintBindingFields){
     if(Object.prototype.hasOwnProperty.call(after.boundVariables,key))previous.boundVariables[key]=after.boundVariables[key];
     else delete previous.boundVariables[key];
    }
   }
   record.value=JSON.stringify(previous);
  }else record.value=current.value;
  record.fields=current.fields;
  for(const key of ownPaintChanges.get(id)??[])fields.add(key);
  ownPaintChanges.set(id,fields);
 }
 function recordTextChanges(changes:readonly {nodeId:string;text:string}[]){
  if(!textOnly)throw Error('AUDIT_ACTION_UNAVAILABLE');
  const updates=new Map<Observation,Record<string,any>>(),renamed=new Set<string>();
  const expected=(record:Observation)=>{if(!record.value)throw Error('AUDIT_SOURCE_CHANGED');let value=updates.get(record);if(!value){value=JSON.parse(record.value);updates.set(record,value!);}return value!;};
  for(const change of changes){
   const record=nodes.get(change.nodeId);
   if(!record||record.node.type!=='TEXT'||record.node.removed||record.node.characters!==change.text)throw Error('AUDIT_SOURCE_CHANGED');
   const before=JSON.parse(record.value||'null');if(!before||typeof before.characters!=='string')throw Error('AUDIT_SOURCE_CHANGED');
   const value=expected(record);value.characters=change.text;
   // Auto-sizing may change this target's bounds as a direct consequence of our text write.
   // Other observed layers and the screen retain their pre-write evidence.
   if(Object.prototype.hasOwnProperty.call(before,'absoluteBoundingBox'))value.absoluteBoundingBox=record.node.absoluteBoundingBox;
   if(before.autoRename===true&&record.node.autoRename){
    value.name=record.node.name;
    renamed.add(record.node.id);
    const parent=record.node.parent&&nodes.get(record.node.parent.id);
    if(parent?.childNames&&'children'in parent.node){
     const index=parent.node.children.findIndex(child=>child.id===record.node.id);
     if(index<0||parent.childNames[index]!==before.name)throw Error('AUDIT_SOURCE_CHANGED');
     const names=Array.from(parent.childNames);names[index]=record.node.name;parent.childNames=names;
    }
   }
   const reference=before.componentPropertyReferences?.characters;
   if(typeof reference==='string')for(let parent=record.node.parent;parent&&parent.type!=='PAGE'&&parent.type!=='DOCUMENT';parent=parent.parent){
    if(parent.type!=='INSTANCE'||!Object.prototype.hasOwnProperty.call(parent.componentProperties,reference))continue;
    const owner=nodes.get(parent.id);if(!owner)throw Error('AUDIT_SOURCE_CHANGED');
    const properties=expected(owner).componentProperties as [string,string][];
    const property=properties.find(([key])=>key===reference),current=parent.componentProperties[reference];
    // Only the actual bound TEXT property may advance with the completed target.
    if(current.type==='TEXT'&&property&&property[1]===before.characters&&String(current.value)===change.text)property[1]=change.text;
    break;
   }
  }
  for(const [record,value]of updates){record.value=JSON.stringify(value);if(record.node.type==='TEXT')record.text=value.characters;}
  if(inlineTexts)for(const query of textQueries){
   const ids=query.root.findAll(query.predicate).map(node=>node.id);
   const before=query.ids.filter(id=>!renamed.has(id)),after=ids.filter(id=>!renamed.has(id));
   if(before.length!==after.length||before.some((id,index)=>id!==after[index]))throw Error('AUDIT_SOURCE_CHANGED');
   query.ids=ids;
  }
 }
 function related(event:NodeChangeEvent):Map<Observation,boolean>|null{
  if(!event||!Array.isArray(event.nodeChanges)||!event.nodeChanges.length){refuse('notification-unavailable');return null;}
  const records=new Map<Observation,boolean>();
  for(const change of event.nodeChanges){
   const record=nodes.get(change.id);
   if(change.type!=='PROPERTY_CHANGE'){refuse('topology-notification',change.id);return null;}
   if(!record){refuse('outside-observation',change.id);return null;}
   if(!Array.isArray(change.properties)||!change.properties.length||!textOnly&&!change.properties.every(field=>record.fields.has(notificationField(field)))){refuse('unobserved-property',change.id,Array.isArray(change.properties)?change.properties:[]);return null;}
   const ownFields=ownPaintChanges.get(change.id);
   const ownPaint=Boolean(ownFields&&change.properties.every(field=>ownFields.has(field)));
   let node:BaseNode|null=record.node;const seen=new Set<string>();
   while(node&&!seen.has(node.id)){
    seen.add(node.id);
    const observed=nodes.get(node.id);
    if(!observed||!stable(observed))return null;
    records.set(observed,ownPaint&&records.get(observed)!==false);
    node=node.parent;
   }
  }
  return records;
 }
 async function unchanged(event:NodeChangeEvent,allowAsyncIdentity=false):Promise<boolean>{
  if(!ready){if(inlineTexts)queueCaptureChange(event);else queued.push(event);return true;}
  if((traversalCapture||inlineTexts)&&event?.nodeChanges?.length){
   const nodeChanges=event.nodeChanges.filter(change=>!knownOutside(change)&&
    !(hidden.has(change.id)&&change.type==='PROPERTY_CHANGE'&&change.node&&!change.node.removed&&change.node.visible===false));
   if(!nodeChanges.length)return true;
   event=Object.assign({},event,{nodeChanges});
  }
  const records=related(event);if(!records)return false;
  for(const [record,ownPaint] of records)if(record.node.type==='INSTANCE'&&(!textOnly||record.mainCaptured)){
   // Limit post-write identity reads to the modified layer and its ancestors.
   if(!allowAsyncIdentity&&!ownPaint)return refuse('identity-unconfirmed',record.node.id);
   const current=(await readInstance(record.node))?.identity??null;
   if(record.identity===null||current===null)return refuse('identity-unavailable',record.node.id);
   if(current!==record.identity)return refuse('main-component-changed',record.node.id);
  }
  return Array.from(records.keys()).every(stable);
 }
 function knownOutside(change:NodeChange):boolean{
  if(!change.node||change.node.removed||nodes.has(change.id)||hidden.has(change.id)||excluded.has(change.id))return false;
  let node:BaseNode=change.node;
  while(node.type!=='DOCUMENT'&&node.type!=='PAGE'){
   if(node.id!==change.id&&(hidden.has(node.id)||excluded.has(node.id)))return true;
   if(rootIds.has(node.id))return false;
   const parent:BaseNode|null=node.parent;
   if(!parent)return false;
   node=parent;
  }
  return true;
 }
 function verifiedSwapRoot(){
  const root=componentSwap&&nodes.get(componentSwap.rootId);
  return root?.node.type==='INSTANCE'&&root.identity&&root.main?.key===componentSwap?.targetKey?root:undefined;
 }
 // A nested instance can be addressed through its containing frame in a
 // notification. Confirm that path on a child of the verified swap, both
 // in the swap snapshot and under the current instance in this recheck.
 function renderedSwapPath(root:Observation,id:string,fields:readonly string[]){
  if(!componentSwap||componentSwap.restored||nodes.has(id)||hidden.has(id)||excluded.has(id)||
   !fields.includes('mainComponent')||!fields.every(f=>['mainComponent','width','height','effectStyleId'].includes(f)))return false;
  const rootId=root.node.id,separator=rootId.lastIndexOf(';');
  if(separator<0||!id.startsWith(rootId.slice(0,separator+1))||!/^I\d+:\d+(;\d+:\d+){2,}$/.test(id))return false;
  for(const childId of componentSwap.descendantIds){
   if(!childId.startsWith(id+';'))continue;
   const child=nodes.get(childId);
   if(!child?.value||child.node.removed)continue;
   for(let parent=child.node.parent;parent;parent=parent.parent){
    if(parent.id===rootId)return true;
   }
  }
  return false;
 }
 function observedSwapRoot(change:NodeChange,changes:readonly NodeChange[]):Observation|undefined{
  if(!componentSwap||change.type!=='PROPERTY_CHANGE'||!change.properties?.length)return undefined;
  const root=verifiedSwapRoot();
  if(!root)return undefined;
  const fields:readonly string[]=change.properties;
  const paired=()=>changes.some(item=>{
   if(item.id!==root.node.id||item.type!=='PROPERTY_CHANGE')return false;
   const fields:readonly string[]=item.properties??[];
   return fields.includes('mainComponent')||componentSwap.restored&&fields.includes('width')&&fields.includes('height');
  });
  // A paired notification can be scoped to the verified branch even when Figma emits new property names.
  const contentOnly=fields.length===1&&['componentProperties','textStyleId'].includes(fields[0]);
  const ownedBeforeUndo=componentSwap.restored&&!nodes.has(change.id)&&componentSwap.beforeUndoDescendantIds?.has(change.id);
  if(fields.some(field=>swapTopologyFields.has(field)))return undefined;
  const needsProof=!contentOnly&&!ownedBeforeUndo&&!paired();
  if(needsProof&&!renderedSwapPath(root,change.id,fields))return undefined;
  const liveNode=change.node??nodes.get(change.id)?.node;
  const liveParent=liveNode&&!liveNode.removed?liveNode.parent:null;
  if(liveParent){
   if(needsProof&&liveNode?.id===root.node.id)return root;
   for(let parent:BaseNode|null=liveParent;parent;parent=parent.parent){
    if(parent.id===root.node.id)return root;
   }
   return undefined;
  }
  if(needsProof)return !liveNode||liveNode.removed?root:undefined;
  if(ownedBeforeUndo||componentSwap.descendantIds.has(change.id))return root;
  // Temporary rendered children can disappear during the swap or its verified undo.
  const prefix=(root.node.id.startsWith('I')?root.node.id:'I'+root.node.id)+';';
  if(change.id.startsWith(prefix)&&/^\d+:\d+(;\d+:\d+)*$/.test(change.id.slice(prefix.length))&&paired())return root;
  return undefined;
 }
 function swapStyleOwner(record:Observation,properties:readonly string[]|undefined,changes:readonly NodeChange[]):Observation|undefined{
  if(record.node.type!=='INSTANCE'||properties?.length!==1||properties[0]!=='textStyleId')return undefined;
  const root=verifiedSwapRoot();
  if(!root)return undefined;
  for(let parent=root.node.parent;parent;parent=parent.parent){
   if(parent.id!==record.node.id)continue;
   // Figma can repeat a child's style event on its containing instance.
   if(changes.some(item=>item.type==='PROPERTY_CHANGE'&&String(item.properties?.[0])==='textStyleId'&&
    observedSwapRoot(item,changes)===root))return root;
   break;
  }
  return undefined;
 }
 function queueCaptureChange(event:NodeChangeEvent){
  if(captureNotificationsOverflow)return;
  queuedChangeCount+=Math.max(1,event?.nodeChanges?.length??0);
  if(queuedChangeCount>MAX_CAPTURE_NOTIFICATION_CHANGES){captureNotificationsOverflow=true;queued.length=0;return;}
  queued.push(event);
 }
 async function finishCapture(guard:()=>void):Promise<Impact|null>{
  ready=true;
  const result:Impact=new Map(),checked=new Map<string,Observation>();
  const instances=new Map<string,InstanceNode>();
  let scopedSwapChange:{id:string;fields:string[]}|undefined;
  const events=queued.splice(0);
  if(captureNotificationsOverflow){refuse('notification-overflow');return null;}
  for(const event of events){
   if(!event?.nodeChanges?.length){refuse('notification-unavailable');return null;}
   for(const change of event.nodeChanges){
    guard();
    if(knownOutside(change)||hidden.has(change.id)&&change.type==='PROPERTY_CHANGE'&&change.node&&!change.node.removed&&change.node.visible===false)continue;
    let record=nodes.get(change.id);
    if(change.type!=='PROPERTY_CHANGE'){refuse('topology-notification',change.id);return null;}
    if(!record){
     record=observedSwapRoot(change,event.nodeChanges);
     if(record?.node.type!=='INSTANCE'){refuse('outside-observation',change.id);return null;}
     scopedSwapChange??={id:change.id,fields:Array.from(change.properties??[])};
     result.set(record.node.id,null);
     instances.set(record.node.id,record.node);
    }else{
     // Figma emits mainComponent for swaps even though NodeChangeProperty omits it.
     const properties:readonly string[]|undefined=change.properties;
     const instance=record.node.type==='INSTANCE'?record.node:null;
     const verifyIdentity=instance&&properties?.includes('mainComponent');
     const observedFields=record.fields;
     if(!properties?.length||!properties.every(field=>observedFields.has(notificationField(field))||verifyIdentity&&field==='mainComponent')){
      const descendantOwner=observedSwapRoot(change,event.nodeChanges);
      const root=descendantOwner??swapStyleOwner(record,properties,event.nodeChanges);
      if(root?.node.type!=='INSTANCE'){refuse('unobserved-property',change.id,Array.from(properties??[]));return null;}
      scopedSwapChange??={id:change.id,fields:Array.from(properties??[])};
      result.set(record.node.id,null);
      result.set(root.node.id,null);
      if(!descendantOwner)checked.set(root.node.id,root);
      instances.set(root.node.id,root.node);
     }
     if(verifyIdentity){
      if(!record.mainCaptured||!record.identity){refuse('identity-unavailable',change.id,['mainComponent']);return null;}
      instances.set(change.id,instance);
     }
    }
    for(let node:BaseNode|null=record.node;node&&!checked.has(node.id);node=node.parent){
     guard();
     const observed=nodes.get(node.id);
     if(!observed){refuse('node-unreadable',node.id);return null;}
     checked.set(node.id,observed);
    }
   }
  }
  const currentIdentities=new Map<string,string|null>();
  if(instances.size)await forEachWithConcurrency(Array.from(instances),8,async ([id,node])=>{
   guard();
   const current=await readInstance(node);guard();
   currentIdentities.set(id,current?.identity??null);
  });
  // Read the synchronous facts after the component lookup, which can yield.
  for(const [id,record] of checked){
   guard();
   const fields=readChangedFields(record,true);
   if(!fields){refuse('node-unreadable',id);return null;}
   if(currentIdentities.has(id)){
    const identity=currentIdentities.get(id);
    if(!identity){refuse('identity-unavailable',id,['mainComponent']);return null;}
    if(identity!==record.identity){
     if(result.get(id)===null){refuse('main-component-changed',id,['mainComponent']);return null;}
     fields.add('mainComponent');
    }
   }
   if(!fields.size)continue;
   refuse('observed-facts-changed',id,Array.from(fields));
   if(fields.has('parent')||fields.has('removed')||fields.has('children'))return null;
   if(result.get(id)!==null)result.set(id,fields);
  }
  if(scopedSwapChange)refuse('swap-branch-unobserved',scopedSwapChange.id,scopedSwapChange.fields);
  guard();return result;
 }
 function readChangedFields(record:Observation,includeChildNames=false):Set<string>|null{
  const latest=readObservation(record).value;
  if(!latest||!record.value)return null;
  const fields=new Set<string>();
  if(latest!==record.value){
   const before=JSON.parse(record.value),after=JSON.parse(latest);
   for(const name of new Set(Object.keys(before).concat(Object.keys(after)))){
    if(JSON.stringify(before[name])!==JSON.stringify(after[name]))fields.add(name);
   }
   if(record.node.type==='TEXT'){
    for(const field of ['typographyBindings','typographySegments']){
     if(fields.has(observedFieldName(field))&&JSON.stringify(bindingEvidence(before,field))!==JSON.stringify(bindingEvidence(after,field)))fields.add(field);
    }
   }
  }
  const capturedNames=record.childNames;
  if(includeChildNames&&capturedNames)try{
   const names=childNames(record.node);
   if(names.length!==capturedNames.length||names.some((name,index)=>name!==capturedNames[index]))fields.add('childNames');
  }catch{return null;}
  return fields;
 }
 async function impacts(event:NodeChangeEvent):Promise<Impact|null>{
  if(!event?.nodeChanges?.length)return null;
  const result:Impact=new Map();
  for(const change of event.nodeChanges){
   if(knownOutside(change))continue;
   const record=nodes.get(change.id);
   if(!record){
    if(hidden.has(change.id)&&change.node&&!change.node.removed&&change.node.visible===false)continue;
    const branch=observedSwapRoot(change,event.nodeChanges);
    if(branch?.node.type!=='INSTANCE')return null;
    if(result.get(branch.node.id)!==null){
     if(branch.identity!==(await readInstance(branch.node))?.identity||
      observationChange(branch,['parent','removed']))return null;
     result.set(branch.node.id,null);
    }
    continue;
   }
   if(change.type!=='PROPERTY_CHANGE'||!record.value){result.set(change.id,null);continue;}
   const fields=readChangedFields(record);
   if(!fields){result.set(change.id,null);continue;}
   for(const field of change.properties||[])if(!record.fields.has(notificationField(field)))fields.add(field);
   if(record.node.type==='INSTANCE'&&record.mainCaptured&&record.identity!==(await readInstance(record.node))?.identity)fields.add('mainComponent');
   if(fields.size&&result.get(change.id)!==null){
    for(const field of result.get(change.id)||[])fields.add(field);
    result.set(change.id,fields);
   }
  }
  return result;
 }
 function dependencies(targets:readonly string[],bindingField?:'fill'|'stroke'|'text'|'component',page?:PageNode){
  const records=new Map<Observation,readonly string[]|null>();
  if(page){
   const record=nodes.get(page.id);
   if(!record)return null;
   records.set(record,['id','type','removed','explicitVariableModes']);
  }
  for(const id of targets){
   const target=nodes.get(id);
   if(!target)return null;
   const typography=bindingField==='text'&&target.node.type==='TEXT';
   const paint=bindingField==='fill'||bindingField==='stroke';
   const resolvedModes=paint&&target.value?JSON.parse(target.value).resolvedVariableModes:null;
   const hasResolvedModes=isModeMap(resolvedModes);
   // Figma reports inherited effective modes on the paint consumer. Ancestors
   // still provide explicit modes and context, including when setting a mode.
   const context=typography||paint&&hasResolvedModes?explicitModeContext:contextFields;
   const fields=typography?typographyFields:paint?
    contextFields.concat(bindingField==='fill'?['fills','fillStyleId','textSegments']:['strokes','strokeStyleId']):null;
   const seen=new Set<string>();
   for(let node:BaseNode|null=target.node;node&&!seen.has(node.id);node=node.parent){
    seen.add(node.id);
    const record=nodes.get(node.id);
    if(!record)return null;
    if(node===target.node)records.set(record,fields);
    else if(!records.has(record)||context===contextFields&&records.get(record)===explicitModeContext){
     records.set(record,context);
    }
   }
  }
  // A shared frame can expose collections absent from this instance. Only
  // compare its effective modes after confirming the full instance snapshot.
  const component=bindingField==='component'&&targets.length===1?nodes.get(targets[0]):undefined;
  function relevant(record:Observation,change:ObservationChange|null,report?:ModeReport){
   if(!component||record===component||record.node.type!=='FRAME'||!record.value||
    change?.fields.length!==1||change.fields[0]!=='resolvedVariableModes')return change;
   const nodeId=component.node.id;
   function decision(result:ObservationChange|null,reason:string,total=0,checked=0){
    report?.({nodeId,reason,outcome:result?'blocked':'kept',total,checked});
    return result;
   }
   const targetChange=observationChange(component);
   if(targetChange||!component.value)return decision(targetChange||change,'instance-changed');
   const before=JSON.parse(record.value),current=readObservation(record).value;
   if(!current)return decision(change,'frame-unreadable');
   const after=JSON.parse(current),modes=JSON.parse(component.value).resolvedVariableModes;
   const old=before.resolvedVariableModes,next=after.resolvedVariableModes;
   if(!isModeMap(old)||!isModeMap(next)||!isModeMap(modes)||!isModeMap(before.explicitVariableModes))
    return decision(change,'mode-map-unavailable');
   if(JSON.stringify(before.explicitVariableModes)!==JSON.stringify(after.explicitVariableModes))
    return decision(change,'explicit-mode-changed');
   const diff=Array.from(new Set([...Object.keys(old),...Object.keys(next)])).filter(id=>old[id]!==next[id]);
   if(!diff.length)return decision(change,'mode-delta-unavailable');
   const shared=diff.filter(id=>Object.prototype.hasOwnProperty.call(modes,id));
   const conflict=shared.find(id=>Object.prototype.hasOwnProperty.call(old,id)||next[id]!==modes[id]);
   if(conflict){
    const reason=!Object.prototype.hasOwnProperty.call(next,conflict)?'mode-removed':
     Object.prototype.hasOwnProperty.call(old,conflict)?'mode-changed':'mode-conflict';
    return decision(change,reason,diff.length,shared.length);
   }
   return decision(null,shared.length?'matching-modes':'unrelated-modes',diff.length,shared.length);
  }
  function assertCurrent(){
   for(const [record,fields] of records){
    const change=relevant(record,observationChange(record,fields));
    if(change)throw actionSourceChanged(change);
   }
  }
  return {
   assertCurrent,
   async verify(guard:()=>void){
    guard();assertCurrent();
    const instances=Array.from(records.keys()).filter(record=>record.node.type==='INSTANCE');
    await forEachWithConcurrency(instances,8,async record=>{
     guard();
     const current=await readInstance(record.node as InstanceNode);guard();
     if(!current||current.identity!==record.identity){
      throw actionSourceChanged({reason:current?'main-component-changed':'identity-unavailable',nodeId:record.node.id,fields:['mainComponent']});
     }
    });
    guard();assertCurrent();
   },
   affectedBy(changes:Impact,report?:ModeReport):ObservationChange|null{
    for(const [record,fields] of records){
     const nodeId=record.node.id,impact=changes.get(nodeId);
     if(impact===null)return {reason:'node-unreadable',nodeId,fields:[]};
     if(!impact)continue;
     const changed=fields?fields.filter(field=>impact.has(field)):Array.from(impact);
     if(changed.length){
      const change=relevant(record,{reason:'observed-facts-changed',nodeId,fields:Array.from(new Set(changed.map(observedFieldName)))},report);
      if(change)return change;
     }
    }
    return null;
   },
  };
 }
 function assertTextCurrent(guard:()=>void,verifyCollectedRead=false){
  if(!textOnly)throw Error('AUDIT_ACTION_UNAVAILABLE');
  for(const record of nodes.values()){guard();if(!stable(record))throw Error('AUDIT_SOURCE_CHANGED');}
  if(inlineTexts){
   if(captureNotificationsOverflow){refuse('notification-overflow');throw Error('AUDIT_SOURCE_CHANGED');}
   assertTextQueries(guard);
   if(!ready||verifyCollectedRead)for(const item of textReads.values()){guard();assertTextRead(item);}
  }
  guard();
 }
 function assertTextMutationEvidence(nodeId:string){
  const record=nodes.get(nodeId);
  if(!textOnly||record?.node.type!=='TEXT')throw Error('AUDIT_ACTION_SOURCE_CHANGED');
  for(let node:BaseNode|null=record.node;node&&node.type!=='PAGE'&&node.type!=='DOCUMENT';node=node.parent){
   const observed=nodes.get(node.id);
   if(!observed)throw actionSourceChanged({reason:'outside-observation',nodeId:node.id,fields:[]});
   if(observed.optionalUnreadable?.length)throw actionSourceChanged({reason:'node-unreadable',nodeId:node.id,fields:observed.optionalUnreadable});
   const latest=read(node);
   const unreadable=latest.optionalUnreadable??(latest.unreadableField?[latest.unreadableField]:[]);
   if(latest.value===null||unreadable.length)throw actionSourceChanged({reason:'node-unreadable',nodeId:node.id,fields:unreadable});
  }
 }
 async function verify(guard:()=>void){
  const checkpoint=createCooperativeYield(guard);
  if(textOnly){
   const instances:Observation[]=[];
   for(const record of nodes.values()){
    await checkpoint();if(!stable(record))throw Error('AUDIT_SOURCE_CHANGED');
    if(record.mainCaptured)instances.push(record);
   }
   await forEachWithConcurrency(instances,8,async record=>{
    guard();const current=(await readInstance(record.node as InstanceNode))?.identity??null;guard();
    if(current!==record.identity){refuse('main-component-changed',record.node.id);throw Error('AUDIT_SOURCE_CHANGED');}
   });
   // Text can change during a native lookup before Figma delivers nodechange.
   assertTextCurrent(guard);
   if(inlineTexts&&!ready){
    ready=true;
    for(const event of queued.splice(0))if(!await unchanged(event,true))throw Error('AUDIT_SOURCE_CHANGED');
    assertTextCurrent(guard);
   }
   return;
  }
  for(const record of nodes.values()){
   await checkpoint();if(record.value!==null&&!stable(record))throw Error('AUDIT_SOURCE_CHANGED');
   if(record.node.type==='INSTANCE'&&record.identity!==null){const current=(await readInstance(record.node))?.identity??null;guard();if(current!==record.identity){refuse(current===null?'identity-unavailable':'main-component-changed',record.node.id);throw Error('AUDIT_SOURCE_CHANGED');}}
  }
  guard();
 }
 const snapshot:AuditSceneSnapshot={
  getChildren(node){
   if(excluded.has(node.id))return [];
   const children=nodes.get(node.id)?.children??('children'in node?node.children:[]);
   return excluded.size?children.filter(child=>!excluded.has(child.id)):children;
  },
  getChildNames(node){
   const record=nodes.get(node.id);
   if(!record)throw Error('AUDIT_SOURCE_CHANGED');
   record.childNames??=childNames(node);
   return record.childNames;
  },
  isVisible(node){return !hidden.has(node.id)&&!excluded.has(node.id)&&(nodes.get(node.id)?.visible??node.visible!==false);},
  getText(node){return nodes.get(node.id)?.text??node.characters;},
  async getMainComponent(node,readMain){
   if(inlineTexts)observeTextNode(node);
   const record=nodes.get(node.id);if(record?.mainCaptured)return record.main;
   if(inlineTexts&&record){
    textGuard();const instance=await readInstance(node);textGuard();
    record.main=instance?.main??null;record.identity=instance?.identity??null;record.mainCaptured=true;return record.main;
   }
   return record?.main??(readMain?readMain(node):node.getMainComponentAsync());
  },
  getMainComponentReadIssue(nodeId){return nodes.get(nodeId)?.mainReadIssue;},
  assertTextCurrent:textOnly?assertTextCurrent:undefined,
  observeTextQuery(root,predicate,matches){
   if(!inlineTexts)return;
   textGuard();textQueries.push({root:root as SceneNode&ChildrenMixin,predicate,ids:matches.map(node=>node.id)});
   for(const node of matches){
    let boundary:BaseNode|null=null;
    for(let current:BaseNode|null=node;current;current=current.parent){
     if('visible'in current&&current.visible===false)boundary=current;
     if(current.id===root.id)break;
    }
    if(boundary)hidden.add(boundary.id);
    observeTextNode(boundary??node,!!boundary);
   }
  },
  observeTextRead(node,root,read){
   if(!inlineTexts)return;
   const item={node,root,read};assertTextRead(item);textReads.set(node.id,item);
  },
 };
 return{
  unchanged,verify,snapshot,assertTextCurrent,assertTextMutationEvidence,assertNodeCurrent,recordPaintChange,recordTextChanges,queueCaptureChange,finishCapture,impacts,dependencies,diagnostic:()=>diagnostic,
  observedNode(id:string){return nodes.get(id)?.node;},
  beginTextRead(){
   if(!textOnly)throw Error('AUDIT_ACTION_UNAVAILABLE');
   const before=new Map(Array.from(nodes,([id,record])=>[id,Object.assign({},record,{fields:new Set(record.fields),optionalUnreadable:record.optionalUnreadable?.slice()})]));
   const queries=textQueries.length,reads=new Map(textReads),hiddenBefore=new Set(hidden);
   // Discard only unfinished read caches; notifications and invalidation are never rolled back.
   return ()=>{
    nodes.clear();for(const [id,record]of before)nodes.set(id,record);
    textQueries.length=queries;textReads.clear();for(const [id,item]of reads)textReads.set(id,item);
    hidden.clear();for(const id of hiddenBefore)hidden.add(id);
   };
  },
  async prepareTexts(roots:SceneNode[],guard:()=>void){
   if(!textOnly)throw Error('AUDIT_ACTION_UNAVAILABLE');
   inlineTexts=true;textGuard=guard;
   for(const root of roots){rootIds.add(root.id);textRoots.add(root.id);observeTextNode(root);}
   guard();return roots;
  },
  paintPreimage(id:string){const node=nodes.get(id)?.node;return node?read(node).value:null;},
  async beginTraversal(roots:SceneNode[],guard:()=>void,exclude?:ComponentExclusion,readMain?:(node:InstanceNode)=>Promise<ComponentNode|null>){
   traversalCapture=true;
   const checkpoint=createCooperativeYield(guard,undefined,designTraversalBudget);
   const readNativeMain=readMain??((node:InstanceNode)=>node.getMainComponentAsync());
   async function captureMain(node:InstanceNode):Promise<ReturnType<typeof inspectMainComponent>>{
    guard();
    let component:ComponentNode|null;
    try{ component=await readNativeMain(node); }
    catch{
     await checkpoint();
     guard();
     try{ component=await readNativeMain(node); }
     catch(error){
      guard();
      return {instance:null,issue:`getMainComponentAsync завершился ошибкой после повтора (${readFailureReason(error)}).`};
     }
    }
    guard();
    return inspectMainComponent(component,true);
   }
   const mainReads=new Map<string,ReturnType<typeof captureMain>>();
   function main(node:InstanceNode){
    let pending=mainReads.get(node.id);
    if(!pending){pending=captureMain(node);mainReads.set(node.id,pending);}
    return pending;
   }
   snapshot.shouldSkipShared=async node=>{
    if(!exclude)return false;
    if(excluded.has(node.id))return true;
    const key=node.type==='INSTANCE'?(await main(node)).instance?.main.key:
     node.type==='COMPONENT'||node.type==='COMPONENT_SET'?node.key:getDetachedLibraryComponentKey(node);
    guard();
    return excludeByKey(node,key,exclude);
   };
   async function capture(node:BaseNode){
    if(nodes.has(node.id))return;
    const children=node.type!=='PAGE'&&node.type!=='DOCUMENT'&&'children'in node?Array.from(node.children):undefined;
    const record:Observation=Object.assign({node,children,identity:null,main:null},read(node,children));
    nodes.set(node.id,record);
    if(node.type==='INSTANCE'){
     const {instance,issue}=await main(node);guard();
     record.main=instance?.main??null;record.identity=instance?.identity??null;
     record.mainReadIssue=issue;record.mainCaptured=true;
    }
   }
   const included:SceneNode[]=[];
   for(const root of roots){
    const lineage:BaseNode[]=[];
    for(let node:BaseNode|null=root;node;node=node.parent){await checkpoint();lineage.unshift(node);}
    let skip=false;
    for(const node of lineage){
     if(node.type!=='DOCUMENT'&&node.type!=='PAGE'&&await snapshot.shouldSkipShared(node as SceneNode)){skip=true;break;}
    }
    if(skip)continue;
    rootIds.add(root.id);included.push(root);
    for(const ancestor of lineage.slice(0,-1))await capture(ancestor);
   }
   requireIncludedRoots(included,roots);
   snapshot.prepareNodes=async candidates=>{
    await forEachWithConcurrency(candidates,8,async node=>{
     await checkpoint();
    if(node.visible===false){hidden.add(node.id);return;}
     if(!await snapshot.shouldSkipShared!(node))await capture(node);
    });
    guard();
   };
   return included;
  },
  async prepare(roots:SceneNode[],guard:()=>void,verifyBeforeUse=true,exclude?:ComponentExclusion){
   if(textOnly)for(const root of roots)textRoots.add(root.id);
   const checkpoint=createCooperativeYield(guard),expanded=new Set<string>();
   const instances=new Map<string,Awaited<ReturnType<typeof readInstance>>>();
   let included=roots;
   if(!textOnly&&exclude){
    const checked=new Set<string>();
    snapshot.shouldSkipShared=async(node:SceneNode)=>{
     if(checked.has(node.id))return excluded.has(node.id);
     guard();
     let key:string|null;
     if(node.type==='INSTANCE'){
      const instance=await readInstance(node);guard();
      instances.set(node.id,instance);
      key=instance?.main.key??null;
     }else{
      key=node.type==='COMPONENT'||node.type==='COMPONENT_SET'?node.key:getDetachedLibraryComponentKey(node);
     }
     checked.add(node.id);
     return excludeByKey(node,key,exclude);
    };
    included=[];
    for(const root of roots){
     const ancestry:SceneNode[]=[];
     let parent:BaseNode|null=root;
     while(parent&&parent.type!=='PAGE'&&parent.type!=='DOCUMENT'){
      await checkpoint();
      ancestry.push(parent);
      parent=parent.parent;
     }
     while(ancestry.length&&!await snapshot.shouldSkipShared(ancestry[ancestry.length-1]))ancestry.pop();
     if(!ancestry.length)included.push(root);
    }
    requireIncludedRoots(included,roots);
   }
   const stack=included.map(node=>({node:node as BaseNode,descend:true}));
   while(stack.length){
    await checkpoint();const {node,descend}=stack.pop()!;
    if(node.type!=='PAGE'&&node.type!=='DOCUMENT'&&snapshot.shouldSkipShared&&await snapshot.shouldSkipShared(node))continue;
    let record=nodes.get(node.id);
    if(!record){record=Object.assign({node,identity:null,main:null},read(node));nodes.set(node.id,record);if(node.parent)stack.push({node:node.parent,descend:false});}
    if(descend&&!expanded.has(node.id)&&node.type!=='PAGE'&&node.type!=='DOCUMENT'&&'children'in node){
     expanded.add(node.id);
     try{
      const children=(node as unknown as ChildrenMixin).children;
      if(!verifyBeforeUse)record.children=Array.from(children);
      for(const child of record.children??children)stack.push({node:child,descend:true});
     }catch{record.value=null;if(textOnly)record.unreadableField='children';}
    }
   }
   if(textOnly){
    const instances=new Set<InstanceNode>();
    for(const root of roots)if(root.type==='INSTANCE')instances.add(root);
    for(const record of nodes.values())if(record.node.type==='TEXT'){
     await checkpoint();
     for(let parent=record.node.parent;parent&&parent.type!=='PAGE'&&parent.type!=='DOCUMENT';parent=parent.parent){
      if(parent.type==='INSTANCE')instances.add(parent);
     }
    }
    await forEachWithConcurrency(Array.from(instances),8,async node=>{
     guard();const record=nodes.get(node.id)!;const instance=await readInstance(node);guard();
     record.main=instance?.main??null;record.identity=instance?.identity??null;record.mainCaptured=true;
    });
   }else for(const record of nodes.values())if(record.node.type==='INSTANCE'){
    await checkpoint();
    const instance=instances.has(record.node.id)?instances.get(record.node.id):await readInstance(record.node);
    guard();
    if(!verifyBeforeUse)record.main=instance?.main??null;
    record.identity=instance?.identity??null;
   }
   if(verifyBeforeUse)await verify(guard);
   ready=true;
   for(const event of queued)if(!await unchanged(event,true))throw Error('AUDIT_SOURCE_CHANGED');
   queued.length=0;guard();return included;
  },
 };
}
