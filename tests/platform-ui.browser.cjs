// Canonical working UI plus isolated React states. Every network request is blocked.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {pathToFileURL}=require('node:url'),{buildSync}=require('esbuild');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
(async()=>{
 const output=process.env.DESIGN_CHECK_QA_ROOT;if(!output)throw Error('Set DESIGN_CHECK_QA_ROOT');fs.mkdirSync(output,{recursive:true});
 const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'apollo-platform-browser-'));
 let browser;const errors=[];try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
 const page=await browser.newPage({viewport:{width:800,height:860},reducedMotion:'reduce'});page.on('pageerror',e=>errors.push(e.message));await page.route(/^https?:/,r=>r.abort());
 await page.addInitScript(()=>{parent.postMessage=({pluginMessage:r})=>{if(r?.type==='design-check-ui-request')queueMicrotask(()=>dispatchEvent(new MessageEvent('message',{source:window,data:{pluginMessage:{type:'design-check-ui-result',schemaVersion:r.schemaVersion,requestId:r.requestId,operation:r.operation,result:null}}})));};});
 await page.goto(pathToFileURL(path.resolve(__dirname,'../dist/ui.html')).href);await page.evaluate(()=>document.fonts.ready);
 const designIcon=page.locator('.apollo-navigation button[title="Дизайн"]>svg');
 const iconGeometry=()=>designIcon.evaluate(n=>{const r=n.getBoundingClientRect();return [r.width,r.height];});
 assert.deepEqual(await iconGeometry(),[20,20],'active Design icon matches Figma DiamondsThinline20Icon');
 await page.getByRole('button',{name:'Тулзы',exact:true}).click();
 assert.deepEqual(await iconGeometry(),[20,20],'inactive Design icon retains the20px slot');
 const glass=page.getByRole('button',{name:'Заменить на Liquid Glass',exact:true}),picker=page.locator('[title="Платформа"]>button');
 for(const platform of ['Desktop','MobileWeb','iOS','Android']){
  await picker.click();await page.getByRole('group',{name:'Платформа',exact:true}).getByRole('button',{name:platform,exact:true}).click();
  assert.equal(await glass.count(),platform==='iOS'?1:0);
  assert.equal(await page.getByRole('button',{name:'Перевести на Glyph-26',exact:true}).count(),platform==='MobileWeb'?0:1);
 }
 await page.getByRole('button',{name:'Открыть настройки Apollo',exact:true}).click();const settings=page.getByRole('dialog',{name:'Настройки Apollo',exact:true});
 for(const label of ['Канал','Подключить каталоги','Тип страницы','Подготовить пример'])assert.equal(await settings.getByText(label,{exact:true}).count(),0);
 await page.screenshot({path:path.join(output,'settings-800.png')});await page.keyboard.press('Escape');
 // Direct component fixtures exercise real production components without invoking native/model calls.
 const source=`import React from 'react';import {createRoot} from 'react-dom/client';
 import {ReglyphSkill} from './src/skills/reglyph/ReglyphSkill';import {AuditOverview} from './src/design-check/AuditOverview';import {V3Findings} from './src/v3-audit/V3Findings';import {GlassurSkill} from './src/skills/glassur/GlassurSkill';
 const {buildV3Groups}=require('./src/v3-audit/ui-model');
 const root=createRoot(document.getElementById('root'));let listeners=new Set();window.calls=[];
 const png='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="8" fill="black"/></svg>');
 const target={key:'new',baseName:'Новая иконка',name:'New',familyId:'new',library:'Glyph 26'};
 const initial={status:'idle',context:{channelId:'b2b',pickerLabel:'Desktop'},supported:true,available:true,rows:[],observedRows:[],images:new Map([['new',{image:png}]]),previewErrors:new Set(),catalog:{newIcons:[target]},previewGeneration:0,error:'',planStale:false};
 let state=initial;const emit=patch=>{state={...state,...patch};for(const f of listeners)f();};
 const row={rowId:'old',oldKey:'old',newKey:'new',name:'Старая иконка',library:'Glyph',ids:['old'],image:png,desktopSelectable:true,reviewGroup:'ready'};
 const client={subscribe:f=>{listeners.add(f);return()=>listeners.delete(f);},getState:()=>state,busy:()=>false,open:()=>Promise.resolve(),closePreview(){},watchPreview:()=>()=>{},previewFailed(){},dismissConfirmation(){},options:()=>[{id:'all',name:'Все',items:[target]}],choose:()=>{window.calls.push('choose');},skip(){},largePreview(){window.calls.push('preview');},focus:()=>window.calls.push('focus'),undo:()=>window.calls.push('undo'),reset:()=>emit({...initial}),start:()=>emit({status:'preview',rows:[row]}),replace:()=>{window.calls.push('replace');emit({status:'done',rows:[],result:{replaced:1,skipped:0,failed:0}});},retryReplace(){},back:()=>emit({status:'preview',rows:[row]}),decideSelection(){}};
 window.patch=patch=>emit(patch);window.fixture=(kind,patch={})=>{state={...initial,...patch};root.render(kind==='reglyph'?<ReglyphSkill client={client}/>:kind==='overview'?<AuditOverview newNavigation busy={!!patch.busy} summary={buildV3Groups({visibleViews:{},glyph26:{status:'complete'},...patch.result},{pickerLabel:'Desktop'},{stale:!!patch.stale})} progress="" checkedScope="Экран" onOpen={g=>window.calls.push(g.id)} onBase={()=>{}} resultId="run"/>:kind==='findings'?<V3Findings category={{id:'glyph26',entries:[],connected:true,incomplete:!!patch.incomplete}} stale={!!patch.stale} busy={!!patch.busy} client={{}} runId="run" mutationAvailable={true}/>:<GlassurSkill client={client}/>);};
 window.fixture('reglyph');`;
 const built=buildSync({stdin:{contents:source,resolveDir:path.resolve(__dirname,'..'),loader:'tsx'},bundle:true,write:false,outfile:path.join(scratch,'fixture.js'),platform:'browser',format:'iife',loader:{'.module.css':'local-css'},define:{'process.env.NODE_ENV':'"production"'}});
 const css=fs.readFileSync(path.resolve(__dirname,'../dist/ui.html'),'utf8').match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1]||'';
 fs.writeFileSync(path.join(scratch,'index.html'),'<html><head><meta charset="UTF-8"><style>'+css+'\n'+built.outputFiles.filter(f=>f.path.endsWith('.css')).map(f=>f.text).join('\n')+'</style></head><body><div id="root"></div><script>'+built.outputFiles.find(f=>f.path.endsWith('.js')).text+'</script></body></html>');
 await page.goto(pathToFileURL(path.join(scratch,'index.html')).href);
 await page.getByRole('button',{name:'Перевести на Glyph-26',exact:true}).click();await page.getByText('Давай обновим иконки',{exact:true}).waitFor();
 const workspace=page.locator('.apollo-reglyph-workspace');
 async function geometry(){return workspace.evaluate(d=>{const rect=e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height];};return {dialog:rect(d),header:rect(d.querySelector('header')),close:rect(d.querySelector('.apollo-skill-close')),mascot:rect(d.querySelector('.apollo-shared-stage>img,.apollo-mascot')),button:rect(d.querySelector('footer button')),font:getComputedStyle(d.querySelector('h2')).fontSize,overflow:d.scrollWidth>d.clientWidth};});}
 const initialBounds=await geometry();assert.deepEqual(initialBounds.dialog,[8,8,784,844]);assert.equal(initialBounds.font,'22px');assert.deepEqual(initialBounds.mascot.slice(2),[162,166]);assert.equal(initialBounds.button[3],48);assert.equal(initialBounds.overflow,false);
 await page.screenshot({path:path.join(output,'glyph-idle-800.png')});
 await page.getByRole('button',{name:'Проверить',exact:true}).click();await page.getByRole('heading',{name:'Готовы к замене',exact:false}).waitFor();
 assert.equal(await page.locator('.apollo-reglyph-bubble').count(),0);assert.equal(await page.locator('.apollo-reglyph-icon-card').first().evaluate(n=>n.getBoundingClientRect().height),80);
 await page.screenshot({path:path.join(output,'glyph-result-800.png')});
 await page.getByRole('button',{name:'Показать в макете: Старая иконка',exact:true}).click();assert(await page.evaluate(()=>window.calls.includes('focus')));
 await page.getByRole('button',{name:'Выбрать замену: Старая иконка',exact:true}).click();await page.getByRole('dialog',{name:'Выбери иконку из Glyph 26',exact:true}).waitFor();await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Превью: Старая иконка',exact:true}).click();await page.getByRole('dialog',{name:'Старая иконка',exact:true}).waitFor();await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Заменить · 1',exact:true}).click();await page.locator('.apollo-reglyph-workspace .quality-clean').waitFor();await page.screenshot({path:path.join(output,'glyph-clean-800.png')});
 await page.evaluate(()=>window.patch({status:'preview',rows:[],result:null}));await page.locator('.apollo-reglyph-workspace .quality-clean').waitFor();
 await page.evaluate(()=>window.patch({planStale:true}));assert.equal(await page.locator('.apollo-reglyph-workspace .quality-clean').count(),0);
 await page.evaluate(()=>window.patch({planStale:false,error:'Не все слои прочитаны'}));assert.equal(await page.locator('.apollo-reglyph-workspace .quality-clean').count(),0);
 await page.getByRole('button',{name:'Закрыть: Перевести на Glyph-26',exact:true}).click();await workspace.waitFor({state:'detached'});
 for(const patch of [{},{stale:true},{result:{glyph26:{status:'incomplete'}}},{busy:true}]){
  await page.evaluate(patch=>window.fixture('overview',patch),patch);await page.waitForTimeout(30);assert.equal(await page.locator('.quality-clean').count(),Object.keys(patch).length?0:1);
 }
 await page.evaluate(()=>window.fixture('overview',{result:{visibleViews:{glyph26:[{id:'old',name:'Old',glyph26Status:'violation'}]}}}));await page.getByRole('button',{name:'Иконки: 1 замечаний',exact:true}).click();assert(await page.evaluate(()=>window.calls.includes('icons')));
 assert.equal(await page.getByRole('button',{name:'Иконки: 1 замечаний',exact:true}).getAttribute('data-tone'),'critical');
 for(const stale of [false,true]){
  await page.evaluate(stale=>window.fixture('overview',{stale,result:{visibleViews:{relevance:{update:[{id:'update',name:'Component'}]}},glyph26:{status:'complete'}}}),stale);
  const zero=page.getByRole('button',{name:'Иконки: 0 замечаний',exact:true});await zero.waitFor();
  assert.equal(await zero.getAttribute('data-tone'),'clean');
  assert.equal(await zero.evaluate(n=>getComputedStyle(n).backgroundColor),'rgb(188, 232, 203)');
  assert.equal(await page.getByRole('button',{name:'Компоненты: 1 замечаний',exact:true}).getAttribute('data-tone'),'attention');
  if(stale)await page.getByRole('heading',{name:'Нужно повторить проверку',exact:true}).waitFor();
 }
 await page.screenshot({path:path.join(output,'categories-zero-green-800.png')});

 await page.evaluate(()=>window.fixture('findings'));await page.locator('.quality-clean').waitFor();
 await page.evaluate(()=>window.fixture('findings',{stale:true}));assert.equal(await page.locator('.quality-clean').count(),0);
 await page.emulateMedia({reducedMotion:'no-preference'});await page.evaluate(()=>window.fixture('overview'));await page.locator('.quality-clean').waitFor();await page.screenshot({path:path.join(output,'design-clean-800.png')});
 await page.evaluate(()=>window.fixture('glassur',{status:'preview',catalog:{targets:[]},unreadable:0,stale:false}));
 await page.getByRole('button',{name:'Заменить на Liquid Glass',exact:true}).click();await page.locator('.apollo-glassur-workspace .quality-clean').waitFor();
 for(const patch of [{stale:true},{stale:false,unreadable:1},{unreadable:0,error:'Не все слои прочитаны'}]){
  await page.evaluate(p=>window.patch(p),patch);assert.equal(await page.locator('.apollo-glassur-workspace .quality-clean').count(),0);
 }
 await page.keyboard.press('Escape');
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'platform-browser.json'),JSON.stringify({status:'PASS',viewport:[800,860],designIcon:[20,20],zeroCategoryTone:'clean',initialBounds,errors,network:'blocked',providerCalls:0,figmaCalls:0},null,2));console.log('PASS platform cards/settings/Web icon circle/Glyph layout and existing modals/green guarded states at800');
 }finally{await browser?.close();fs.rmSync(scratch,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
