'use strict';
const {createGlassyBlurFooter}=require('../glassur/blur-footer');
const {createGlassyAppearance}=require('../glassur/appearance');
function createLiquidGlassPatternEvaluator(api,registry,guard=()=>{}){
 const catalog=registry?.migration?.catalog,rule=catalog?.patterns?.find(rule=>rule.kind==='blur-footer');
 if(!rule)return {candidate:()=>false,identify:async()=>null};
 const footer=createGlassyBlurFooter(api,catalog,{guard}),appearance=createGlassyAppearance(api,catalog.appearance);
 const candidate=node=>footer.candidate(node)&&!footer.candidate(node.parent);
 return {candidate,async identify(node){
  guard();if(!candidate(node))return null;
  try{
   const mode=await appearance.capture(node);guard();const plan=await footer.plan(node,mode);guard();
   return {status:plan.changed?'legacy':'current',source:rule.source,ruleId:rule.ruleId,reason:null,targetKey:rule.target.key};
  }catch(error){guard();return {status:'unknown',source:rule.source,ruleId:rule.ruleId,reason:error.message,targetKey:rule.target.key};}
 }};
}
module.exports={createLiquidGlassPatternEvaluator};
