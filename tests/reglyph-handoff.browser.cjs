// Real Design Check entry -> real ReGlyph client/native engine; synthetic Figma only.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {pathToFileURL}=require('node:url'),{buildSync}=require('esbuild');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {createReglyphBridge}=require('../src/skills/reglyph/native');
function fixture(post){
 const storage=new Map(),nodes=new Map(),writes=[],reviewReads=[],replaced=[];
 const page={id:'page',type:'PAGE',selection:[]},frame={id:'frame',type:'FRAME',name:'Проверенная область',parent:page};page.selection=[frame];nodes.set(frame.id,frame);
 const png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAALUlEQVR42mNgGAWjYBSMgqkA4v///w8jYBSMglEwCkbBKBgFo2AUjIJRMApGwShAAABp0wX9vRJ7xQAAAABJRU5ErkJggg==','base64'));
 const oldIcons=[],newIcons=[],mappings=[],candidates=[],components=new Map();
 const family=key=>({type:'COMPONENT_SET',key});
 for(let i=0;i<3;i++){
  const oldKey='old-'+i,newKey='new-'+i;oldIcons.push({key:oldKey,name:'Old '+i});newIcons.push({key:newKey,name:'New '+i,baseName:'Новая иконка '+i,familyId:'family-'+i,width:24,height:24,properties:{Style:'Line',Color:'False'}});mappings.push({oldKey,newKey});
  for(const key of [oldKey,newKey])components.set(key,{key,id:'component-'+key,name:key,type:'COMPONENT',width:24,height:24,children:[],exportAsync:async()=>png});
  const prop='Icon 24#448:2',owner={id:'owner-'+i,type:'INSTANCE',parent:frame,width:128,height:128,x:0,y:0,componentProperties:{Size:{value:'128'}},getMainComponentAsync:async()=>({parent:family('f188fb1de981b2f32966f4844a4b10cffdb81c35')})};
  const props={Size:{type:'VARIANT',value:'24'},Type:{type:'VARIANT',value:'Icon'},[prop]:{type:'INSTANCE_SWAP',value:'component-'+oldKey}};
  const slot={id:'slot-'+i,type:'INSTANCE',parent:owner,width:80,height:80,x:24,y:24,componentProperties:props,getMainComponentAsync:async()=>({parent:family('913a526e98f177533ca3e4495d6658d0120e6afe')}),setProperties(patch){writes.push([this.id,patch]);for(const key in patch)props[key].value=patch[key];}};
  const icon={id:'icon-'+i,type:'INSTANCE',name:'Старая иконка '+i,parent:slot,width:24,height:24,x:0,y:0,children:[],componentPropertyReferences:{mainComponent:prop},getMainComponentAsync:async()=>components.get(props[prop].value.replace('component-','')),exportAsync:async()=>png,swapComponent(){throw Error('Use guarded Desktop Content property');}};
  slot.findAllWithCriteria=()=>[icon];for(const n of [owner,slot,icon])nodes.set(n.id,n);candidates.push({id:icon.id,key:oldKey});
 }
 frame.findAllWithCriteria=({types})=>{assert.deepEqual(types,['TEXT'],'review must not rescan selection');return [];};
 const api={currentPage:page,clientStorage:{getAsync:async k=>storage.get(k),setAsync:async(k,v)=>storage.set(k,v)},getNodeByIdAsync:async id=>nodes.get(id),importComponentByKeyAsync:async key=>components.get(key),base64Encode:b=>Buffer.from(b).toString('base64'),viewport:{scrollAndZoomIntoView(){}},commitUndo(){}};
 const base={version:1,scenarioId:'default',oldIcons,newIcons,mappings},catalogs={default:base,services:{version:1,scenarioId:'services',oldIcons:[],newIcons:[{key:'logo',name:'Logo'}],mappings:[]}};
 const bridge=createReglyphBridge({api,post,catalogs,detection:{containers:[],iconViewSets:[]},readReview:(id,platform)=>{assert.equal(id,'accepted-web');assert.equal(platform,'Desktop');reviewReads.push([id,platform]);return {page,roots:[frame],candidates,servicePattern:false};},onReplaced:ids=>replaced.push(...ids)});
 return {bridge,writes,reviewReads,replaced};
}
(async()=>{
 const output=process.env.DESIGN_CHECK_QA_ROOT;if(!output)throw Error('Set DESIGN_CHECK_QA_ROOT');fs.mkdirSync(output,{recursive:true});
 const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'apollo-review-browser-'));let browser;try{
 const app=path.resolve(__dirname,'..');
 const source=`import React from 'react';import {mountDesignCheck} from './src/design-check/index';const {createDesignCheckController}=require('./src/design-check/controller');const {createReglyphClient}=require('./src/skills/reglyph/client');import './src/design-check/new-shell.css';import './src/design-check/integration.css';
 window.sent=[];const client=createReglyphClient({send:m=>{window.sent.push(m);void window.nativeRequest(m);}});window.nativeReply=m=>client.accept(m);client.setContext({channelId:'b2b',pickerLabel:'Desktop'});
 const controller=createDesignCheckController({auditEngine:'v3'});window.controller=controller;
 const state=controller.getState().v3Audit;const icons=[0,1,2].map(i=>({id:'icon-'+i,name:'Старая иконка '+i,componentKey:'old-'+i,glyph26Status:'violation'}));
 controller.setV3AuditState({...state,runId:'accepted-web',kind:'components',busy:false,stale:false,resultSettings:{pickerLabel:'Desktop',channelId:'b2b'},result:{mutationAvailable:true,glyph26:{status:'complete',findings:icons.map(i=>({nodeId:i.id}))},visibleViews:{glyph26:icons},report:{scan:{selection:[{id:'frame',name:'Проверенная область'}]}}}});
 mountDesignCheck(document.getElementById('root'),controller,{}, {reglyphClient:client,v3Client:{busy:()=>false,stop(){},download(){},focus(){},action(){}}});`;
 const built=buildSync({stdin:{contents:source,resolveDir:app,loader:'tsx'},bundle:true,write:false,outfile:path.join(scratch,'app.js'),loader:{'.module.css':'local-css'},platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'}});
 fs.writeFileSync(path.join(scratch,'index.html'),'<html><meta charset="UTF-8"><style>html,body{margin:0;width:100%;height:100%;}*{box-sizing:border-box;}'+built.outputFiles.filter(f=>f.path.endsWith('.css')).map(f=>f.text).join('\n')+'</style><div id="root"></div><script>'+built.outputFiles.find(f=>f.path.endsWith('.js')).text+'</script></html>');
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});const page=await browser.newPage({viewport:{width:800,height:860},reducedMotion:'reduce'}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route(/^https?:/,r=>r.abort());
 let delivery=Promise.resolve();const f=fixture(message=>{delivery=delivery.then(()=>page.evaluate(m=>window.nativeReply(m),message));});
 await page.exposeFunction('nativeRequest',message=>{f.bridge.accept(message);});
 await page.goto(pathToFileURL(path.join(scratch,'index.html')).href);await page.evaluate(()=>document.fonts.ready);
 await page.getByRole('button',{name:'Иконки: 3 замечаний',exact:true}).click();
 await page.getByRole('button',{name:'Перейти',exact:true}).click();await page.getByRole('heading',{name:/Готовы к замене/}).waitFor();
 assert.equal(await page.getByText('Результат ревью недоступен. Повтори проверку в Apollo.',{exact:true}).count(),0);
 assert.equal(await page.locator('.apollo-reglyph-row').count(),3);assert.deepEqual(f.writes,[]);assert.deepEqual(f.reviewReads,[['accepted-web','Desktop']]);
 const sent=await page.evaluate(()=>window.sent);assert.equal(sent.filter(m=>m.operation==='scan').length,0);assert.equal(sent.filter(m=>m.operation==='review').length,1);
 await page.screenshot({path:path.join(output,'review-prepared-800.png')});
 await page.getByRole('button',{name:'Заменить · 3',exact:true}).click();await page.getByText('Готово! Иконки обновлены',{exact:true}).waitFor();assert.equal(f.writes.length,3);assert.deepEqual(f.replaced,['icon-0','icon-1','icon-2']);
 await page.keyboard.press('Escape');await page.locator('.apollo-reglyph-workspace').waitFor({state:'detached'});await page.keyboard.press('Escape');await page.locator('.apollo-audit-results-dialog').waitFor({state:'detached'});
 const metrics=[];
 for(const viewport of [{width:800,height:860},{width:600,height:645}]){
  await page.setViewportSize(viewport);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const value=await page.locator('.apollo-overview-tiles').evaluate(row=>({viewport:[innerWidth,innerHeight],scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,rowScroll:row.scrollWidth,rowClient:row.clientWidth,tiles:[...row.children].map(tile=>{const b=tile.getBoundingClientRect();return {x:b.x,right:b.right,width:b.width,height:b.height,labelFits:tile.lastElementChild.getBoundingClientRect().width<=b.width-12};})}));
  assert.equal(value.tiles.length,4);assert.equal(value.scroll,value.client);assert(value.rowScroll<=value.rowClient);for(const tile of value.tiles){assert(Math.abs(tile.width-tile.height)<1);assert(tile.x>=0&&tile.right<=viewport.width);assert(tile.labelFits);assert(viewport.width===800?Math.abs(tile.width-144)<1:tile.width<144);}
  await page.emulateMedia({reducedMotion:'no-preference'});await page.locator('.apollo-overview-tile').last().hover();await page.waitForTimeout(300);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),viewport.width);await page.mouse.move(0,0);await page.emulateMedia({reducedMotion:'reduce'});
  await page.screenshot({path:path.join(output,'four-circles-'+viewport.width+'.png')});metrics.push(value);
 }
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({status:'PASS',reviewReads:f.reviewReads,writes:f.writes.length,replaced:f.replaced,noManualScan:true,metrics,errors,realFigmaCalls:0,realProviderCalls:0},null,2));console.log('PASS actual Design→Icons→ReGlyph native review/replace; four circles800/600 without horizontal overflow');
 }finally{await browser?.close();fs.rmSync(scratch,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
