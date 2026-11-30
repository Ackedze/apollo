/* Bridge the legacy Appearance palette to the separate LG color modes. */
function createGlassyAppearance(figma,config){
  const legacyKey=config?.legacyCollectionKey,glassKey=config?.glassCollectionKey,collections=new Map();
  function collection(id){
    if(!collections.has(id))collections.set(id,figma.variables.getVariableCollectionByIdAsync(id));
    return collections.get(id);
  }
  async function capture(node){
    for(let n=node;n&&n.type!=='DOCUMENT';n=n.parent)for(const [id,modeId]of Object.entries(n.explicitVariableModes||{})){
      const c=await collection(id);if(!legacyKey||c?.key!==legacyKey)continue;
      const name=c.modes.find(m=>m.modeId===modeId)?.name;
      const mode=name?.match(/(?:^|\s)(Dark|Light)$/i)?.[1];
      if(mode)return{mode:mode.toLowerCase()==='dark'?'Dark':'Light',sourceMode:name,ownerId:n.id};
    }
    return null;
  }
  async function apply(node,appearance){
    if(!appearance)return null;
    const applied=[];
    for(const id of Object.keys(node.resolvedVariableModes||{})){
      const c=await collection(id);if(!glassKey||c?.key!==glassKey)continue;
      const mode=c.modes.find(m=>m.name===(config.modes[appearance.mode]||appearance.mode));
      if(!mode)throw Object.assign(new Error('Нет режима '+appearance.mode+' в палитре LG'),{code:'appearance-mode-missing'});
      node.setExplicitVariableModeForCollection(c,mode.modeId);
      if(node.resolvedVariableModes[id]!==mode.modeId)throw Object.assign(new Error('Не подтвердилась тема LG'),{code:'appearance-validation'});
      applied.push({collectionId:id,modeId:mode.modeId});
    }
    return{...appearance,collections:applied};
  }
  return{capture,apply};
}
if(typeof module!=='undefined')module.exports={createGlassyAppearance};
