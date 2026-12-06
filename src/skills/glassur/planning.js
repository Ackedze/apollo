'use strict';
const {identifyLegacyComponent,excludeResultNavigationBars}=require('../shared/liquid-glass-policy');
function createGlassurPlanner(registry,catalog){
 return {identify(identity){
  const assessment=identifyLegacyComponent(registry,identity);
  const key=assessment.familyKey||assessment.recipeSourceKey;
  return {assessment,source:assessment.status==='legacy'?catalog.sources.find(source=>source.key===key)||null:null};
 }};
}
module.exports={createGlassurPlanner,excludeResultNavigationBars};
