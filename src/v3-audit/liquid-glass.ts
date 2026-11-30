import {sha256Hex} from './utils/sha256';
const {identifyLegacyComponent}=require('../skills/shared/liquid-glass-policy');
export type LiquidGlassData={registry:any|null;error:string|null};
const key=(value:any)=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value);
export const excludeResultNavigationBars=require('../skills/shared/liquid-glass-policy').excludeResultNavigationBars as <T extends {id:string}>(entries:T[],families:Map<string,string>,nodes:Map<string,SceneNode>,registry?:any)=>T[];

export async function readLiquidGlassRegistry(value:any,indexId:string,guard:()=>void):Promise<LiquidGlassData>{
 const fail=()=>{throw Error('AUDIT_LIQUID_GLASS_DATA_INVALID');};
 if(!value||JSON.stringify(value).length>1024*1024||value.schemaVersion!=='apollo.legacy-components.v1'||
    !value.scope||value.platform!=='iOS'||typeof value.sourceIndexDataId!=='string'||!/^[a-f0-9]{64}$/.test(value.sourceIndexDataId)||value.sourceIndexDataId!==indexId||!Array.isArray(value.families)||!value.families.length||value.families.length>256)fail();
 const seen=new Set<string>();
 for(const family of value.families){
  if(!key(family.key)||seen.has(family.key)||typeof family.name!=='string'||!Array.isArray(family.variantKeys)||family.variantKeys.some((k:any)=>!key(k)))fail();
  seen.add(family.key);
  const condition=family.variantCondition;
  if(condition!==null&&condition!==undefined){
   if(typeof condition!=='object'||typeof condition.property!=='string'||condition.equals!=='False'||!condition.variantValues||typeof condition.variantValues!=='object'||Array.isArray(condition.variantValues)||
      (condition.missingPropertyValue!==undefined&&condition.missingPropertyValue!=='False')||
      (condition.valueSource!==undefined&&(condition.valueSource!=='instance-properties'||condition.missingPropertyValue!=='False')))fail();
   for(const [k,v] of Object.entries(condition.variantValues))if(!key(k)||!['True','False'].includes(v as string))fail();
  }
 }
 require('../skills/shared/liquid-glass-data').validateLiquidGlassExtension(value);
 const body=Object.assign({},value);delete body.registryId;delete body.policySource;delete body.policySha256;
 if(await sha256Hex(JSON.stringify(body),guard)!==value.registryId)fail();
 guard();return {registry:value,error:null};
}

export async function evaluateLiquidGlass(node:InstanceNode,main:ComponentNode|null,data:LiquidGlassData,platform:string){
 let variantProperties:Record<string,string>|undefined;
 try{variantProperties=node.variantProperties??undefined;}catch{}
 const assessment=identifyLegacyComponent(data.registry,{platform,mainComponentKey:main?.key,
  nodeType:node.type,name:node.name,mainComponentName:main?(main.parent?.type==='COMPONENT_SET'?main.parent.name:main.name):undefined,
  componentSetKey:main?.parent?.type==='COMPONENT_SET'?main.parent.key:undefined,variantProperties});
 const conditionUnknown=assessment.status==='unknown'&&assessment.reason.startsWith('variant-condition-');
 return assessment.status==='legacy'||conditionUnknown?{status:conditionUnknown?'unknown':'violation',assessment}:null;
}
