'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {buildSync}=require('esbuild'),crypto=require('node:crypto');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),{fixture}=require('./glassur/native-fixture.cjs'),requirements=require('../src/compatibility-requirements.json');
const compiled=buildSync({entryPoints:[path.resolve(__dirname,'../src/v3-audit/native-port.ts')],bundle:true,write:false,platform:'node',format:'cjs',supported:{'object-rest-spread':false}}).outputFiles[0].text;const runtime={exports:{}};new Function('module','exports','require',compiled)(runtime,runtime.exports,require);
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
 try{
  const page=await browser.newPage({viewport:{width:440,height:900}}),sent=[],errors=[];let deliveries=Promise.resolve(),cancel=null,releaseCatalog=null,holdGlyphScan=false,heldGlyphScan=null;const indexRequests=[];
  page.on('pageerror',e=>errors.push(e.message));const received=[];const emit=message=>{received.push(message);deliveries=deliveries.then(()=>{if(!page.isClosed())return page.evaluate(m=>window.emitPlugin(m),message);}).catch(error=>{if(!page.isClosed())throw error;});};const port=runtime.exports.createV3NativePort({pluginVersion:'fixture',post:emit,readRevision:()=>0,isUnavailable:()=>false,canMutate:()=>true,onBusy(){},onMutation(){}});const f=fixture(emit,{readRegistry:guard=>port.loadLiquidGlassPolicy(guard)});
  const catalog=structuredClone(require('./fixtures/glassur-catalog.json'));for(const target of catalog.targets)target.fileKey=target.fileKey||'SyntheticLibrary';const registry={schemaVersion:'apollo.legacy-components.v1',sourceIndexDataId:'a'.repeat(64),platform:'iOS',scope:catalog.scope,migration:{schemaVersion:'apollo.liquid-glass-migration.v1',catalog},families:catalog.sources.map(source=>({key:source.key,name:source.name,variantKeys:source.variants.map(v=>v.key),source:'catalog'}))};registry.registryId=crypto.createHash('sha256').update(JSON.stringify(registry)).digest('hex');
  await page.exposeFunction('nativeRequest',m=>{
   sent.push(m);if(m.type==='v3-audit-data-response'){port.accept(m);return;}if(f.bridge.accept(m))return;
   if(m.type==='reglyph-context'&&heldGlyphScan){const old=heldGlyphScan;heldGlyphScan=null;emit({type:'reglyph-result',schemaVersion:old.schemaVersion,requestId:old.requestId,revision:old.revision,error:'Cancelled'});}
   if(m.type==='ready')emit({type:'selection',pageId:'page',id:'frame',name:'Экран',valid:true});
   if(m.type==='design-check-ui-request')emit({type:'design-check-ui-result',schemaVersion:m.schemaVersion,requestId:m.requestId,operation:m.operation,result:null});
   if(m.type==='v3-audit-cancel')cancel=m;
   if(m.type==='reglyph-request'){
    if(m.operation==='ready'){releaseCatalog=()=>{emit({type:'reglyph-event',schemaVersion:m.schemaVersion,requestId:m.requestId,revision:m.revision,event:{type:'catalog',catalog:{scenarioId:'default',oldIcons:[],newIcons:[{key:'new-icon',name:'Icon',baseName:'Icon'}],observedIcons:[],mappings:[]}}});emit({type:'reglyph-result',schemaVersion:m.schemaVersion,requestId:m.requestId,revision:m.revision,error:null});};return;}
    if(m.operation==='scan'&&holdGlyphScan){heldGlyphScan=m;return;}
    if(m.operation==='scan')emit({type:'reglyph-event',schemaVersion:m.schemaVersion,requestId:m.requestId,revision:m.revision,event:{type:'scan',rows:[],observedRows:[],scopeName:'Экран',targetPreviews:[],previewErrors:[]}});
    emit({type:'reglyph-result',schemaVersion:m.schemaVersion,requestId:m.requestId,revision:m.revision,error:null});
   }
  });
  await page.addInitScript(()=>{window.emitPlugin=data=>window.dispatchEvent(new MessageEvent('message',{source:window,data:{pluginMessage:data}}));parent.postMessage=data=>void window.nativeRequest(data.pluginMessage);});
  await page.route(/^https?:/,route=>{
   const url=new URL(route.request().url());if(url.pathname==='/v1/audit-data/legacy-components')return route.fulfill({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify(registry)});
   if(url.pathname.includes('compact-index'))indexRequests.push(url.pathname);
   if(url.pathname!=='/health')return route.abort();
   return route.fulfill({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify({ok:true,proxy:{version:requirements.minProxyVersion},compatibility:{protocolVersion:requirements.protocolVersion,data:{state:'ready',version:'a'.repeat(64),schemaVersion:requirements.dataSchemaVersion,profileVersion:requirements.dataProfiles.at(-1),deliveryProfile:requirements.deliveryProfile,generatedAt:'2026-11-30T00:00:00Z'}}})});
  });
  await page.goto(pathToFileURL(path.resolve(__dirname,'../dist/ui.html')).href);await page.getByRole('button',{name:'Desktop',exact:true}).click();await page.getByRole('button',{name:'iOS',exact:true}).click();
  const conflict=page.getByRole('dialog',{name:'Уже запущена проверка макета',exact:true});
  for(const [card,selector,kind]of [['Перевести на Glyph-26','.apollo-reglyph-workspace','reglyph-request'],['Заменить на Liquid Glass','.apollo-glassur-workspace','glassur-request']]){
   cancel=null;await page.getByRole('button',{name:'Проверка',exact:true}).click();const before=sent.filter(m=>m.type==='v3-audit-run').length;await page.getByRole('button',{name:'Проверить',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.apollo-overview-total .is-checking'));
   assert.equal(sent.filter(m=>m.type==='v3-audit-run').length,before+1);await page.getByRole('button',{name:'Тулзы',exact:true}).click();await page.getByRole('button',{name:card,exact:true}).click();const skill=page.locator(selector),check=skill.getByRole('button',{name:'Проверить',exact:true}),scans=()=>sent.filter(m=>m.type===kind&&m.operation==='scan').length,initial=scans();
   await check.click();assert.equal(await conflict.count(),0);assert(cancel);assert.equal(scans(),initial);assert.equal(await check.isDisabled(),true);
   await check.evaluate(element=>element.click());assert.equal(scans(),initial);assert.equal(sent.filter(m=>m.type==='v3-audit-cancel'&&m.requestId===cancel.requestId).length,1);
   emit({type:'v3-audit-cancelled',schemaVersion:cancel.schemaVersion,requestId:cancel.requestId,code:'AUDIT_CANCELLED'});
   if(kind==='reglyph-request'){for(let i=0;i<200&&!releaseCatalog;i++)await new Promise(resolve=>setTimeout(resolve,10));assert(releaseCatalog);assert.equal(scans(),initial);releaseCatalog();releaseCatalog=null;}
   for(let i=0;i<200&&scans()===initial;i++)await new Promise(resolve=>setTimeout(resolve,10));assert.equal(scans(),initial+1);
   if(kind==='glassur-request')await skill.getByRole('button',{name:'Заменить · 6',exact:true}).waitFor({timeout:10000}).catch(async error=>{console.error(await skill.innerText());console.error(JSON.stringify(received.slice(-12).map(m=>({type:m.type,operation:m.operation,event:m.event?.type,message:m.event?.message,code:m.code}))),JSON.stringify(sent.slice(-12).map(m=>({type:m.type,operation:m.operation,error:m.error}))));throw error;});else await skill.getByRole('heading',{name:'Здесь иконок не нашлось',exact:true}).waitFor();
   await skill.getByRole('button',{name:'Закрыть: '+card,exact:true}).click();await skill.waitFor({state:'detached'});
  }
  await page.reload();await page.getByRole('button',{name:'Desktop',exact:true}).click();await page.getByRole('button',{name:'iOS',exact:true}).click();
  await page.getByRole('button',{name:'Проверить',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.apollo-overview-total .is-checking'));const run=sent.filter(m=>m.type==='v3-audit-run').at(-1),readyBefore=sent.filter(m=>m.type==='reglyph-request'&&m.operation==='ready').length;
  await page.getByRole('button',{name:'Тулзы',exact:true}).click();await page.getByRole('button',{name:'Перевести на Glyph-26',exact:true}).click();const glyph=page.locator('.apollo-reglyph-workspace');assert.equal(await conflict.count(),0);
  assert.equal(sent.filter(m=>m.type==='reglyph-request'&&m.operation==='ready').length,readyBefore);
  emit({type:'v3-audit-error',schemaVersion:run.schemaVersion,requestId:run.requestId,code:'AUDIT_FAILED'});
  for(let i=0;i<200&&!releaseCatalog;i++)await new Promise(resolve=>setTimeout(resolve,10));assert(releaseCatalog);releaseCatalog();releaseCatalog=null;
  await page.waitForFunction(()=>!document.querySelector('.apollo-reglyph-workspace .apollo-skill-footer button')?.disabled);assert.equal(sent.filter(m=>m.type==='reglyph-request'&&m.operation==='ready').length,readyBefore+1);
  holdGlyphScan=true;await glyph.getByRole('button',{name:'Проверить',exact:true}).click();for(let i=0;i<200&&!heldGlyphScan;i++)await new Promise(resolve=>setTimeout(resolve,10));assert(heldGlyphScan);
  await glyph.getByRole('button',{name:'Закрыть: Перевести на Glyph-26',exact:true}).click();await glyph.waitFor({state:'detached'});
  await page.getByRole('button',{name:'Заменить на Liquid Glass',exact:true}).click();const glass=page.locator('.apollo-glassur-workspace');await glass.getByRole('button',{name:'Проверить',exact:true}).click();await glass.getByRole('button',{name:'Заменить · 6',exact:true}).waitFor();assert.equal(heldGlyphScan,null);assert.equal(indexRequests.length,0);
  assert.deepEqual(errors,[]);console.log('PASS: full layout review conflict in ReGlyph and Glassur; no confirmation dialog; auto-cancel waits for native acknowledgement before starting a skill; duplicate clicks do not start twice; delayed ReGlyph catalog still starts the scan; Glassur cancels a running icon scan; real native registry transport without full Athena index; 440px');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
