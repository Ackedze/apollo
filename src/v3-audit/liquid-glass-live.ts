const {identifyLegacyComponent,excludeResultNavigationBars}=require('../skills/shared/liquid-glass-policy');
import type {LiquidGlassData} from './liquid-glass';

// Re-read original findings only. Undo can restore a different native handle with the same ID.
export async function readTrackedLiquidGlass(ids:string[],rootIds:string[],pageId:string,data:LiquidGlassData,guard:()=>void){
 const registry=data?.registry,roots=new Set(rootIds),nodes=new Map<string,SceneNode>(),families=new Map<string,string>();
 const targets=new Set<string>((registry?.migration?.catalog?.targets||[]).flatMap((family:any)=>family.variants.map((variant:any)=>variant.key)));
 const patterns=require('../skills/shared/liquid-glass-patterns').createLiquidGlassPatternEvaluator(figma,registry,guard);
 const updates:any[]=[];
 for(const id of ids){
  guard();
  try{
   const node=await figma.getNodeByIdAsync(id);guard();
   let parent:BaseNode|null=node,inside=false,shown=true;
   while(parent&&parent.type!=='PAGE'){if(roots.has(parent.id))inside=true;if('visible'in parent&&(parent.visible===false||('opacity'in parent&&parent.opacity===0)))shown=false;parent=parent.parent;}
   if(!node||node.removed||!['INSTANCE','FRAME'].includes(node.type)||!inside||!shown||parent?.id!==pageId){updates.push({id,status:'current'});continue;}
   if(!registry){updates.push({id,status:'unknown'});continue;}
   if(node.type==='FRAME'){
    const assessment=await patterns.identify(node);guard();
    updates.push(assessment?.status==='legacy'?{id,status:'legacy',classification:'violation',reason:assessment.reason,matchBasis:'pattern',source:'proxy-pattern'}:{id,status:assessment?.status==='current'?'current':'unknown'});continue;
   }
   if(node.type!=='INSTANCE'){updates.push({id,status:'unknown'});continue;}
   nodes.set(id,node);
   const main=await node.getMainComponentAsync();guard();let variantProperties;
   try{variantProperties=node.variantProperties;}catch{}
   const assessment=identifyLegacyComponent(registry,{platform:'iOS',nodeType:node.type,name:node.name,
    mainComponentName:main?(main.parent?.type==='COMPONENT_SET'?main.parent.name:main.name):undefined,
    mainComponentKey:main?.key,componentSetKey:main?.parent?.type==='COMPONENT_SET'?main.parent.key:undefined,variantProperties});
   if(assessment.status==='legacy'){
    if(assessment.familyKey)families.set(id,assessment.familyKey);
    updates.push({id,status:'legacy',classification:'violation',reason:assessment.reason||null,matchBasis:assessment.matchBasis||null,source:assessment.source||null});
   }else updates.push({id,status:assessment.status==='not-applicable'||assessment.reason==='outside-scope-or-unavailable-identity'&&main&&targets.has(main.key)?'current':'unknown'});
  }catch{guard();updates.push({id,status:'unknown'});}
 }
 const legacy=updates.filter(update=>update.status==='legacy'),kept=new Set(excludeResultNavigationBars(legacy,families,nodes,registry).map((update:any)=>update.id));
 guard();return updates.map(update=>update.status==='legacy'&&!kept.has(update.id)?{id:update.id,status:'current'}:update);
}
