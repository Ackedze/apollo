'use strict';
// Frozen pre-scope audit rules for old Proxy/Pages v1 responses; never a migration catalog.
const legacyAuditScope=require('./liquid-glass-v1-audit-scope.json');
const hasOwn=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);
function identifyLegacyComponent(registry,{platform,mainComponentKey,componentSetKey,variantProperties,nodeType,name,mainComponentName}){
 if(!registry||platform!==registry.platform)return {status:'not-applicable'};
 const scope=registry.scope||legacyAuditScope,withdrawnFamilies=new Set(scope?.excludedFamilies||[]);
 if(withdrawnFamilies.has(mainComponentKey)||withdrawnFamilies.has(componentSetKey))return {status:'not-applicable',reason:'owner-withdrawn-family'};
 const sourceName=typeof mainComponentName==='string'?mainComponentName:name;
 for(const rule of scope?.nameRules||[])if(nodeType==='INSTANCE'&&!rule.excludeInstanceNames.includes(name)&&typeof sourceName==='string'&&rule.names.includes(sourceName.trim().replace(/\s+/g,' '))){
  return {status:'legacy',source:registry.scope?'proxy-rule':'local-rule',reason:rule.reason,sourceFamily:rule.sourceFamily,recipeSourceKey:rule.sourceKey,matchBasis:typeof mainComponentName==='string'?'main-component-name':'instance-name'};
 }
 const matches=registry.families.filter(family=>family.key===mainComponentKey||family.key===componentSetKey||family.variantKeys.includes(mainComponentKey)||
  family.variantCondition&&hasOwn(family.variantCondition.variantValues,mainComponentKey));
 if(matches.length>1)return {status:'unknown',reason:'identity-conflict'};
 if(!matches.length)return {status:'unknown',reason:'outside-scope-or-unavailable-identity'};
 if(withdrawnFamilies.has(matches[0].key))return {status:'not-applicable',reason:'owner-withdrawn-family'};
 const condition=matches[0].variantCondition;
 let reason;
 if(condition){
  const instanceState=condition.valueSource==='instance-properties';
  const readable=variantProperties!==null&&typeof variantProperties==='object'&&!Array.isArray(variantProperties);
  if(instanceState&&!readable)return {status:'unknown',reason:'variant-condition-unavailable'};
  const observed=variantProperties&&hasOwn(variantProperties,condition.property)?variantProperties[condition.property]:undefined;
  const recorded=hasOwn(condition.variantValues,mainComponentKey)?condition.variantValues[mainComponentKey]:undefined;
  const confirmedMissing=readable&&!hasOwn(variantProperties,condition.property);
  const instanceValue=observed??(confirmedMissing?condition.missingPropertyValue:undefined);
  if((observed!==undefined&&!['False','True'].includes(observed))||
     (!instanceState&&instanceValue!==undefined&&recorded!==undefined&&instanceValue!==recorded)){
   return {status:'unknown',reason:'variant-condition-conflict'};
  }
  const value=instanceValue??(instanceState?undefined:recorded);
  if(value===undefined)return {status:'unknown',reason:'variant-condition-unavailable'};
  if(value!==condition.equals)return {status:'not-applicable',familyKey:matches[0].key};
  if(instanceState)reason=confirmedMissing?'variant-property-missing':'variant-property-disabled';
 }
 const result={status:'legacy',familyKey:matches[0].key,source:matches[0].source,
  matchBasis:matches[0].key===mainComponentKey?'main-component-key':matches[0].variantKeys.includes(mainComponentKey)||condition&&hasOwn(condition.variantValues,mainComponentKey)?'variant-key':'component-set-key'};
 if(reason)result.reason=reason;
 return result;
}

// Only a legacy ResultScreen owns its Navbar replacement. Other old children remain findings.
function excludeResultNavigationBars(entries,families,nodes,registry){
 if(!registry)return entries;
 const scope=registry.scope||legacyAuditScope;
 const navigationBarKeys=new Set(scope.resultScreen.navigationBarKeys);
 const results=new Set(entries.filter(entry=>families.get(entry.id)===scope.resultScreen.familyKey).map(entry=>entry.id));
 return entries.filter(entry=>{
  if(!navigationBarKeys.has(families.get(entry.id)))return true;
  let parent=nodes.get(entry.id)?.parent;
  while(parent){if(results.has(parent.id))return false;parent=parent.parent;}
  return true;
 });
}
module.exports={identifyLegacyComponent,excludeResultNavigationBars};
