'use strict';
const key=value=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value);
function validateLiquidGlassExtension(registry){
 const fail=()=>{throw Error('AUDIT_LIQUID_GLASS_DATA_INVALID');};
 const availability=registry.migrationAvailability;
 if(availability!==undefined&&(!availability||availability.status!=='unavailable'||registry.migration!==undefined||!['not-configured','missing','invalid','catalog-mismatch','unavailable'].includes(availability.reason)))fail();
 const scope=registry.scope;
 if(scope!==undefined){
  if(!scope||!Array.isArray(scope.excludedFamilies)||!scope.excludedFamilies.every(key)||
   !Array.isArray(scope.protectedFiles)||!scope.protectedFiles.every(v=>typeof v==='string')||
   !scope.resultScreen||!key(scope.resultScreen.familyKey)||!['glassProperty','presetProperty'].every(k=>typeof scope.resultScreen[k]==='string')||
   !Array.isArray(scope.resultScreen.navigationBarKeys)||!scope.resultScreen.navigationBarKeys.every(key)||!Array.isArray(scope.nameRules))fail();
  for(const rule of scope.nameRules)if(!rule||!key(rule.sourceKey)||!['names','excludeInstanceNames'].every(k=>Array.isArray(rule[k])&&rule[k].every(v=>typeof v==='string'))||!['reason','sourceFamily'].every(k=>typeof rule[k]==='string'))fail();
 }
 if(registry.migration!==undefined){
  const migration=registry.migration,catalog=migration?.catalog;
  if(migration?.schemaVersion!=='apollo.liquid-glass-migration.v1'||!catalog||!scope||JSON.stringify(scope)!==JSON.stringify(catalog.scope))fail();
  if(catalog.appearance){const c=catalog.appearance;if(!key(c.legacyCollectionKey)||!key(c.glassCollectionKey)||c.modes?.Dark!=='Dark'||c.modes?.Light!=='Light')fail();}
  if(catalog.patterns!==undefined){
   if(!Array.isArray(catalog.patterns)||catalog.patterns.length>1)fail();
   for(const rule of catalog.patterns){
    if(rule.kind!=='blur-footer'||rule.ruleId!=='apollo.liquid-glass.blur-footer'||rule.source?.family!=='blur-footers'||rule.source.key!=='glassy:legacy-footer'||rule.target?.key!=='glassy:blur-footer'||!Array.isArray(rule.target.variants)||rule.target.variants.length!==1||rule.target.variants[0].key!==rule.target.key||rule.target.structural!==true)fail();
    if(!['frameNames','keyboardNameHints','extraKeyboardKeys','buttonFamilies'].every(name=>Array.isArray(rule[name]))||!rule.frameNames.length||rule.frameNames.some(v=>typeof v!=='string'||v.length>100)||typeof rule.footerName!=='string'||!rule.extraKeyboardKeys.every(key)||!rule.buttonFamilies.every(key)||!key(rule.keyboardBackgroundVariableKey)||typeof rule.keyboardFamilyId!=='string'||typeof rule.buttonNamePrefix!=='string'||!Number.isFinite(rule.blurRadius)||rule.blurRadius<0||!Number.isFinite(rule.buttonBottomPadding))fail();
    for(const mode of ['Light','Dark'])if(!Array.isArray(rule.fills?.[mode])||!rule.fills[mode].length||rule.fills[mode].length>4||rule.fills[mode].some(p=>p.type!=='SOLID'||!['NORMAL','OVERLAY','HARD_LIGHT'].includes(p.blendMode)||!Number.isFinite(p.opacity)||p.opacity<0||p.opacity>1||!['r','g','b'].every(k=>Number.isFinite(p.color?.[k])&&p.color[k]>=0&&p.color[k]<=1)))fail();
    if(!catalog.appearance||!catalog.spacingVariables?.keys||!key(catalog.spacingVariables.keys['0']))fail();
   }
  }
  if(catalog.tabbarSignatures){
   const rules=catalog.tabbarRules,signatures=catalog.tabbarSignatures;
   if(!rules||!key(rules.legacyFamilyKey)||!key(rules.selectedTabFamilyKey)||!catalog.targets.some(f=>f.id===rules.targetFamilyId)||!rules.presets||!Object.keys(rules.presets).length||!Array.isArray(rules.defaults)||rules.defaults.length>32)fail();
   for(const preset of Object.values(rules.presets))if(typeof preset!=='string'||!Array.isArray(signatures[preset])||!signatures[preset].length)fail();
   for(const rule of rules.defaults)if(!rule||!key(rule.iconKey)||!key(rule.iconSetKey)||!['label','targetLabel'].every(k=>typeof rule[k]==='string'&&rule[k].trim().length&&rule[k].length<=200)||rule.preset!==undefined&&!Array.isArray(signatures[rule.preset]))fail();
  }
  for(const group of ['targets','sources','dependencies','legacyDependencies']){
   if(!Array.isArray(catalog[group])||catalog[group].length>256)fail();
   for(const family of catalog[group]){
    if(!family||!key(family.key)||!Array.isArray(family.variants)||family.variants.length>1024)fail();
    const seen=new Set();
    for(const variant of family.variants){if(!variant||!key(variant.key)||seen.has(variant.key)||variant.properties!=null&&(!variant.properties||Array.isArray(variant.properties)||typeof variant.properties!=='object'))fail();seen.add(variant.key);}
    if(group==='targets'){
     if(!family.definitions||typeof family.definitions!=='object'||typeof family.fileKey!=='string'||typeof family.id!=='string')fail();
     for(const def of Object.values(family.definitions))if(!def||!['BOOLEAN','VARIANT','TEXT','INSTANCE_SWAP'].includes(def.type)||def.type==='VARIANT'&&(!Array.isArray(def.variantOptions)||!def.variantOptions.every(v=>typeof v==='string')||!def.variantOptions.includes(def.defaultValue))||def.type==='BOOLEAN'&&typeof def.defaultValue!=='boolean')fail();
    }
   }
  }
  if(catalog.resultScreen?.key!==scope.resultScreen.familyKey||!Array.isArray(catalog.resultScreen.variants))fail();
 }
}
module.exports={validateLiquidGlassExtension};
