/* Preload approved Core Mobile variables before any spacing mutation. */
function createGlassySpacingVariables(figma,config){
  const cache=new Map(),pending=new Map();
  function fail(message){throw Object.assign(new Error(message),{code:'spacing-variable-unavailable'});}
  async function prepare(values){
    if(!config)return;
    for(const value of new Set(values)){
      if(cache.has(value))continue;
      const key=config.keys[String(value)];if(!key)fail('В Paddings нет переменной '+value+' px');
      if(!pending.has(value))pending.set(value,figma.variables.importVariableByKeyAsync(key).then(v=>{if(v.key!==key||v.resolvedType!=='FLOAT')fail('Изменилась переменная Paddings '+value);cache.set(value,v);return v;}).catch(e=>{pending.delete(value);throw e;}));
      await pending.get(value);
    }
  }
  function set(node,field,value,literal=false){
    if(!config||literal){if(node.boundVariables?.[field])node.setBoundVariable(field,null);if(field!=='width')node[field]=value;return;}
    const variable=cache.get(value);if(!variable)fail('Не подготовлена переменная Paddings '+value+' px');
    if(field!=='width')node[field]=value;node.setBoundVariable(field,variable);
    if(node.boundVariables?.[field]?.id!==variable.id||Math.abs(node[field]-value)>.001)fail('Не подтвердилась привязка '+field+' к Paddings '+value);
  }
  function sheetValues(spacing){const values=[];for(const rule of [spacing?.first,spacing?.last,...spacing?.horizontal||[],...spacing?.vertical||[],...spacing?.gaps||[],...spacing?.componentBottom||[]])if(rule&&!rule.literal){for(const field of ['paddingLeft','paddingRight','paddingTop','paddingBottom','itemSpacing'])if(rule[field]!=null)values.push(rule[field]);}return values;}
  return{prepare,set,sheetValues,clear:()=>{cache.clear();pending.clear();}};
}
if(typeof module!=='undefined')module.exports={createGlassySpacingVariables};
