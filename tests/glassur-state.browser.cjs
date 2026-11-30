'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{pathToFileURL}=require('node:url');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),{fixture}=require('./glassur/native-fixture.cjs');
const out=process.env.DESIGN_CHECK_QA_ROOT;if(!out)throw Error('Set DESIGN_CHECK_QA_ROOT');fs.mkdirSync(out,{recursive:true});
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
 try{
  const page=await browser.newPage({viewport:{width:800,height:900}}),errors=[],sent=[];page.on('pageerror',e=>errors.push(e.message));let deliveries=Promise.resolve();
  let releaseRegistry;const registryWait=new Promise(resolve=>{releaseRegistry=resolve;});
  const f=fixture(message=>{deliveries=deliveries.then(()=>page.evaluate(m=>window.emitPlugin(m),message));},{registryWait});f.addSegmented();f.setTheme('Light');
  await page.exposeFunction('nativeRequest',message=>{sent.push(message);if(f.bridge.accept(message))return null;if(message.type==='design-check-ui-request')return {type:'design-check-ui-result',schemaVersion:message.schemaVersion,requestId:message.requestId,operation:message.operation,result:null};return null;});
  await page.addInitScript(()=>{window.emitPlugin=data=>window.dispatchEvent(new MessageEvent('message',{source:window,data:{pluginMessage:data}}));parent.postMessage=value=>void window.nativeRequest(value.pluginMessage).then(reply=>{if(reply)window.emitPlugin(reply);});});await page.route(/^https?:/,r=>r.abort());
  await page.goto(pathToFileURL(path.resolve(__dirname,'../dist/ui.html')).href);await page.getByRole('button',{name:'Desktop',exact:true}).click();await page.getByRole('button',{name:'iOS',exact:true}).click();await page.getByRole('button',{name:'Тулзы',exact:true}).click();await page.getByRole('button',{name:'Заменить на Liquid Glass',exact:true}).click();
  const workspace=page.locator('.apollo-glassur-workspace');let resumeIdentity;const source=f.node('toggle-0'),readIdentity=source.getMainComponentAsync;source.getMainComponentAsync=()=>new Promise(resolve=>{resumeIdentity=async()=>resolve(await readIdentity());});
  await workspace.getByRole('button',{name:'Проверить',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.apollo-glassur-content')?.getAttribute('aria-busy')==='true');
  await workspace.getByRole('heading',{name:/^Ищу компоненты/}).waitFor();assert.equal(await workspace.locator('.apollo-glassur-scan-progress').count(),0);assert.equal(await workspace.locator('.apollo-glassur-loading-dots span').count(),3);assert.equal(await workspace.locator('.apollo-mascot.is-checking').count(),1);
  releaseRegistry();await workspace.locator('.apollo-glassur-mascot').getByText('Просмотрено слоёв: 1',{exact:true}).waitFor();
  assert.equal(await workspace.locator('.apollo-glassur-bubble p').count(),0);assert.equal(await workspace.locator('.apollo-glassur-loading-dots span').count(),3);assert.equal(await workspace.locator('.apollo-mascot.is-checking').count(),1);
  for(const width of [800,440]){await page.setViewportSize({width,height:900});const mascot=await workspace.locator('.apollo-mascot').boundingBox(),progress=await workspace.locator('.apollo-glassur-scan-progress').boundingBox();assert(progress.y>=mascot.y+mascot.height);assert(progress.x>=0&&progress.x+progress.width<=width);await page.screenshot({path:path.join(out,'scan-under-mascot-'+width+'.png'),animations:'disabled'});}
  await page.setViewportSize({width:800,height:900});assert(resumeIdentity);source.getMainComponentAsync=readIdentity;await resumeIdentity();await workspace.getByRole('button',{name:'Заменить · 6',exact:true}).waitFor();
  const previewColors=await workspace.evaluate(async root=>{const image=root.querySelector('.apollo-glassur-row.is-ready .apollo-glassur-component-preview img');await image.decode();const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);const rgba=Array.from(ctx.getImageData(Math.floor(canvas.width/2),0,1,1).data);return {rgba,background:getComputedStyle(image.parentElement).backgroundColor,visible:rgba.slice(0,3).map(value=>Math.round(value*rgba[3]/255+255*(1-rgba[3]/255)))};});
  assert.equal(previewColors.background,'rgba(0, 0, 0, 0)');assert.equal(previewColors.rgba[3],15);assert.deepEqual(previewColors.visible,[242,243,245]);
  await workspace.locator('.apollo-glassur-row-reason').getByText('В SegmentedControl не выбран ни один сегмент, выбери активный в макете',{exact:false}).waitFor();
  const prompt=page.getByRole('dialog',{name:'Проверить другой макет?',exact:true});
  // Slow Figma read: neither decision should leave an inert dialog covering the workspace.
  const get=f.api.getNodeByIdAsync;let release;
  f.api.getNodeByIdAsync=async id=>id==='page'?new Promise(resolve=>{release=()=>resolve(f.page);}):get(id);
  f.select(true);await prompt.waitFor();await prompt.getByRole('button',{name:'Остаться',exact:true}).click();await prompt.waitFor({state:'detached'});await workspace.getByRole('heading',{name:'Возвращаю выделение…',exact:true}).waitFor();assert(release);release();
  await workspace.getByRole('button',{name:'Заменить · 6',exact:true}).waitFor({state:'visible'});await page.waitForFunction(()=>!document.querySelector('.apollo-glassur-confirm'));f.api.getNodeByIdAsync=get;assert.deepEqual(f.page.selection,[f.frame]);
  // An actual native failure is visible in the confirmation; Check can recover using the new scope.
  f.api.getNodeByIdAsync=async id=>{if(id==='page')throw Error('Не удалось прочитать исходную страницу');return get(id);};f.select(true);await prompt.waitFor();await prompt.getByRole('button',{name:'Остаться',exact:true}).click();await prompt.getByRole('alert').getByText('Не удалось прочитать исходную страницу',{exact:true}).waitFor();
  await page.screenshot({path:path.join(out,'stay-error.png')});f.api.getNodeByIdAsync=get;await prompt.getByRole('button',{name:'Проверить',exact:true}).click();await prompt.waitFor({state:'detached'});await workspace.getByRole('button',{name:'Заменить · 0',exact:true}).waitFor();
  // Return to the original scope, then switch theme after preview and use Stay once more.
  f.select(false);await workspace.getByRole('button',{name:'Новая проверка',exact:true}).click();await workspace.getByRole('button',{name:'Проверить',exact:true}).click();await workspace.getByRole('button',{name:'Заменить · 6',exact:true}).waitFor();
  f.setTheme('Dark');f.select(true);await prompt.waitFor();await prompt.getByRole('button',{name:'Остаться',exact:true}).click();await prompt.waitFor({state:'detached'});const importTarget=f.api.importComponentByKeyAsync;f.api.importComponentByKeyAsync=async()=>{throw Error('Temporary import failure');};await workspace.getByRole('button',{name:'Заменить · 6',exact:true}).click();await workspace.getByRole('heading',{name:'Не всё получилось',exact:true}).waitFor();
  f.api.importComponentByKeyAsync=importTarget;await workspace.getByRole('button',{name:'Попробовать ещё раз',exact:true}).click();await workspace.getByRole('heading',{name:'Почти готово',exact:true}).waitFor();
  assert.equal(f.swaps.length,6);for(let i=0;i<6;i++)assert.equal(f.node('toggle-'+i).resolvedVariableModes.glass,'Dark');assert(sent.filter(m=>m.type==='glassur-request'&&m.operation==='selection-decision').some(m=>m.payload.decision==='switch'));
  f.select(true);await deliveries;assert.equal(await prompt.count(),0);assert.equal(await workspace.getByRole('heading',{name:'Почти готово',exact:true}).count(),1);
  assert.deepEqual(errors,[]);await page.screenshot({path:path.join(out,'dark-after-stay.png')});
 }finally{await browser.close();}
 console.log('PASS: Stay with delayed Figma, visible native error and Check recovery, Light->Dark after preview, original scope restored and LG Dark applied, no selection dialog after completion, visible SegmentedControl error, Retry recovers import failure, search message and animation immediately; layer counter only after data load');
})().catch(error=>{console.error(error);process.exitCode=1;});
