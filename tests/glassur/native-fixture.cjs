const assert=require('node:assert/strict');
const {createGlassurBridge}=require('../../src/skills/glassur/native');
const catalog=require('../fixtures/glassur-catalog.json');
function fixture(post,{registryWait,readRegistry}={}){
 const nodes=new Map(),swaps=[],imports=[];let bridge,fail=false,undos=0;
 const source=catalog.sources.find(s=>s.key==='e08694fa20ccc0a27f5f10c97b7cde6ac0497823'),variant=source.variants.find(v=>v.properties.Checked==='True'&&v.properties.View==='Default'),targetFamily=catalog.targets.find(t=>t.id==='9085:2135');
 const page={id:'page',type:'PAGE',selection:[],children:[]},frame={id:'frame',type:'FRAME',name:'Экран',visible:true,children:[],parent:page},other={id:'other',type:'FRAME',name:'Другой экран',visible:true,children:[],parent:page};nodes.set(page.id,page);nodes.set(frame.id,frame);nodes.set(other.id,other);
 function part(name,children=[]){const node={type:'FRAME',name,visible:true,opacity:1,children,width:64,height:28,resize(w,h){this.width=w;this.height=h;}};for(const c of children)c.parent=node;return node;}
 function tree(){return [part('Item_Statable',[part('BackgroundShape',[part('🎨 Content_Statable')]),part('🎨 ContentGroup',[part('AXLabel'),part('KnobShape',[part('🎨 Content_Statable')])])])];}
 function toggle(i){let main={key:variant.key,parent:{key:source.key,type:'COMPONENT_SET',name:source.name}},props=Object.assign({},variant.properties);
  const node={id:'toggle-'+i,type:'INSTANCE',name:'Переключатель '+i,visible:true,opacity:1,children:[],parent:frame,x:0,y:i*40,width:40,height:24,rotation:0,layoutPositioning:'AUTO',layoutSizingHorizontal:'HUG',layoutSizingVertical:'HUG',
   getMainComponentAsync:async()=>main,get componentProperties(){return props;},get variantProperties(){return Object.fromEntries(Object.entries(props).filter(([,v])=>typeof v==='string'));},
   resize(w,h){this.width=w;this.height=h;},removeOverrides(){props=Object.assign({},variant.properties);},swapComponent(target){if(fail)throw Error('Synthetic swap failed');main=target;props=Object.assign({},target.properties,{'Show AX Label#9085:3':true});this.children=tree();for(const c of this.children)c.parent=this;swaps.push(this.id);},setProperties(values){Object.assign(props,values);}};
  nodes.set(node.id,node);return node;
 }
 frame.children=[0,1,2,3,4,5].map(toggle);
 const toastSource=catalog.sources.find(s=>s.name.trim()==='(n)Toast');const toast={id:'toast',type:'INSTANCE',name:'Toast',visible:true,opacity:1,parent:frame,children:[],variantProperties:{},componentProperties:{},getMainComponentAsync:async()=>({key:toastSource.variants[0].key,parent:{key:toastSource.key,type:'COMPONENT_SET',name:toastSource.name}})};frame.children.push(toast);nodes.set(toast.id,toast);page.children=[frame,other];page.selection=[frame];
 const api={fileKey:'synthetic-work-file',currentPage:page,viewport:{scrollAndZoomIntoView(){}},getNodeByIdAsync:async id=>nodes.get(id),importComponentByKeyAsync:async key=>{imports.push(key);const target=catalog.targets.flatMap(f=>f.variants.map(v=>({f,v}))).find(x=>x.v.key===key);assert(target);const n={id:'master-'+key,type:'COMPONENT',key,properties:target.v.properties,parent:{key:target.f.key,type:'COMPONENT_SET',name:target.f.name}};nodes.set(n.id,n);return n;},commitUndo(){},triggerUndo(){undos++;},setCurrentPageAsync:async next=>{api.currentPage=next;},openExternal(){}};
 const registry={platform:'iOS',scope:catalog.scope,migration:{catalog},families:[source,toastSource].map(s=>({key:s.key,name:s.name,source:'catalog',variantKeys:s.variants.map(v=>v.key)}))};
 bridge=createGlassurBridge({api,post,readRegistry:readRegistry||(async()=>{if(registryWait)await registryWait;return process.env.GLASSUR_POLICY_FIXTURE?require(process.env.GLASSUR_POLICY_FIXTURE):registry;})});
 return {api,page,frame,other,addSegmented(selected=[]){
  const source=catalog.sources.find(s=>s.key==='30c74300ba4a04fca1aafc0301bb18691c949ea2'),variant=source.variants.find(v=>v.properties.Options==='2');
  const node={id:'segmented',type:'INSTANCE',name:'SegmentedControl',visible:true,parent:frame,children:[],componentProperties:{Options:'2'},getMainComponentAsync:async()=>({key:variant.key,parent:{type:'COMPONENT_SET',key:source.key}})};
  for(let i=0;i<2;i++){const option={id:'seg-option-'+i,type:'INSTANCE',name:'Segment',visible:true,parent:node,children:[],componentProperties:{isSelected:selected.includes(i)?'true':'false'},getMainComponentAsync:async()=>({key:selected.includes(i)?'9ec0442ecebda8e7b224bcf804c33bd1f5fc230e':'808423044838999098ebedbe76faa140f1533653',parent:{type:'COMPONENT_SET',key:'973aff90a5fc1435ba15fd6b967441d91b5ec8c0'}})};option.children=[{id:'seg-label-'+i,type:'TEXT',name:'_label',characters:'Segment '+i,visible:true,parent:option}];node.children.push(option);}
  nodes.set(node.id,node);frame.children.push(node);registry.families.push({key:source.key,name:source.name,source:'catalog',variantKeys:source.variants.map(v=>v.key)});return node;
 },setTheme(mode){
  const legacy={id:'legacy',key:catalog.appearance.legacyCollectionKey,modes:[{modeId:'Light',name:'BlueTint Light'},{modeId:'Dark',name:'BlueTint Dark'}]},glass={id:'glass',key:catalog.appearance.glassCollectionKey,modes:[{modeId:'Light',name:'Light'},{modeId:'Dark',name:'Dark'}]};
  api.variables={getVariableCollectionByIdAsync:async id=>({legacy,glass})[id]};frame.explicitVariableModes={legacy:mode};
  for(const node of frame.children.filter(n=>n.type==='INSTANCE')){node.resolvedVariableModes=node.resolvedVariableModes||{glass:'Light'};node.setExplicitVariableModeForCollection=(collection,id)=>{node.resolvedVariableModes[collection.id]=id;};}
 },wrapInSheet(key){const sheet={id:'sheet',type:'INSTANCE',name:'SexyOverlay',visible:true,opacity:1,parent:page,children:[frame],componentProperties:{},variantProperties:{},getMainComponentAsync:async()=>({key:'sheet-variant',parent:{type:'COMPONENT_SET',key}}),swapComponent(){assert.fail('Must not swap SexyOverlay');},setProperties(){assert.fail('Must not change SexyOverlay props');}};frame.parent=sheet;page.children=[sheet,other];page.selection=[sheet];nodes.set(sheet.id,sheet);return sheet;},bridge,swaps,imports,node:id=>nodes.get(id),select(otherSelection){page.selection=[otherSelection?other:frame];bridge.selectionChanged();},fail(value){fail=value;},undos:()=>undos};
}
module.exports={fixture};
