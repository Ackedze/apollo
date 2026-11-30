'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {footerFixture}=require('./glassur/footer-fixture.cjs'),{createGlassurBridge}=require('../src/skills/glassur/native');
const output=process.env.DESIGN_CHECK_QA_ROOT;if(!output)throw Error('Set DESIGN_CHECK_QA_ROOT');fs.mkdirSync(output,{recursive:true});
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
 try{for(const width of [800,440]){
  const page=await browser.newPage({viewport:{width,height:900}}),errors=[],f=footerFixture();page.on('pageerror',error=>errors.push(error.message));let delivery=Promise.resolve();
  const registry=process.env.GLASSUR_POLICY_FIXTURE?require(process.env.GLASSUR_POLICY_FIXTURE):f.registry;
  const bridge=createGlassurBridge({api:f.api,readRegistry:async()=>registry,post:message=>{delivery=delivery.then(()=>page.evaluate(m=>window.emitPlugin(m),message));}});
  await page.exposeFunction('nativeRequest',message=>{if(bridge.accept(message))return null;if(message.type==='design-check-ui-request')return {type:'design-check-ui-result',schemaVersion:message.schemaVersion,requestId:message.requestId,operation:message.operation,result:null};return null;});
  await page.addInitScript(()=>{window.emitPlugin=data=>window.dispatchEvent(new MessageEvent('message',{source:window,data:{pluginMessage:data}}));parent.postMessage=value=>void window.nativeRequest(value.pluginMessage).then(reply=>{if(reply)window.emitPlugin(reply);});});await page.route(/^https?:/,route=>route.abort());
  await page.goto(pathToFileURL(path.resolve(__dirname,'../dist/ui.html')).href);await page.getByRole('button',{name:'Desktop',exact:true}).click();await page.getByRole('button',{name:'iOS',exact:true}).click();await page.getByRole('button',{name:'Тулзы',exact:true}).click();await page.getByRole('button',{name:'Заменить на Liquid Glass',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Заменить на Liquid Glass',exact:true});await dialog.getByRole('button',{name:'Проверить',exact:true}).click();await dialog.getByRole('button',{name:'Заменить · 1',exact:true}).waitFor();
  await dialog.getByText('BlurFooter · Liquid Glass',{exact:true}).waitFor();assert.equal(await dialog.getByRole('button',{name:'Выбрать',exact:true}).count(),0);assert.equal(await dialog.getByRole('button',{name:'Изменить пропсы',exact:true}).count(),0);
  await page.waitForFunction(()=>document.getAnimations().filter(a=>Number.isFinite(a.effect.getTiming().iterations)).every(a=>['finished','idle'].includes(a.playState)));await page.screenshot({path:path.join(output,'footer-preview-'+width+'.png')});
  await dialog.getByRole('button',{name:'Заменить · 1',exact:true}).click();await dialog.getByRole('heading',{name:'Компоненты обновлены',exact:true}).waitFor();assert.equal(f.root.fills[0].opacity,.9);assert.equal(f.root.fills[1].blendMode,'OVERLAY');assert.equal(f.root.effects[0].radius,50);assert.deepEqual(f.root.children,[f.button]);assert.deepEqual(errors,[]);const bounds=await dialog.boundingBox();assert(bounds.x>=0&&bounds.x+bounds.width<=width);assert.equal(await dialog.evaluate(n=>n.scrollWidth<=n.clientWidth),true);
  await page.screenshot({path:path.join(output,'footer-done-'+width+'.png')});await page.close();
 }}finally{await browser.close();}
 console.log('PASS: native footer pattern from Proxy, structural target UI, BlueTint Dark fills, preserved content, 800/440px');
})().catch(error=>{console.error(error);process.exitCode=1;});
