'use strict';
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {createProductStatisticsBridge,PREFIX}=require('../src/product-statistics/native');
const connection=require('../src/product-statistics/public-connection.json');
const {canonical,valid}=require('../src/product-statistics/protocol');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
 try{
  const page=await browser.newPage({viewport:{width:800,height:820}}),errors=[],records=new Map(),now=new Date().toISOString();page.on('pageerror',e=>errors.push(e.message));
  const event={figma_file_key:'fixture',figma_file_name:'Synthetic',page_id:'1:2',user_id:'fixture',user_name:'Fixture',payload:{schema_version:1,event_id:crypto.randomUUID(),operation_id:crypto.randomUUID(),parent_operation_id:null,feature:'check',feature_id:'design-check',skill_version:null,plugin_version:'test',proxy_version:null,data_version:null,event_type:'operation.finished',source:'plugin',operation:'check',status:'completed',started_at:now,occurred_at:now,duration_ms:10,platform:null,is_test:true,metrics:{violations:1},batch_index:null,findings:[]}};
  assert.ok(valid(event));records.set(PREFIX+event.payload.event_id,event);
  const hash=e=>crypto.createHash('sha256').update(canonical(e)).digest('hex');
  const bridge=createProductStatisticsBridge({api:{fileKey:'synthetic',root:{name:'Synthetic'},currentPage:{id:'1:2'},currentUser:{id:'fixture',name:'Fixture'}},storage:{keysAsync:async()=>[...records.keys()],getAsync:async k=>records.get(k),setAsync:async(k,v)=>records.set(k,v),deleteAsync:async k=>records.delete(k)},hash,post:m=>void page.evaluate(m=>{if(m.operation==='ack'&&!m.error)window.__statsAcked=(window.__statsAcked||0)+1;window.dispatchEvent(new MessageEvent('message',{data:{pluginMessage:m},source:window}));},m)});
  await page.exposeFunction('__productStatisticsNative',m=>bridge.accept(m));
  await page.addInitScript(()=>{parent.postMessage=message=>{if(message.pluginMessage?.type==='product-statistics-request')void window.__productStatisticsNative(message.pluginMessage);};});
  await page.route('**/*',route=>route.request().url().startsWith('file:')?route.continue():route.abort());
  await page.route('http://localhost:3001/**',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({success:false})}));
  await page.route(connection.endpoint,route=>{
   const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'POST,OPTIONS'};
   if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
   assert.equal(route.request().headers().authorization,'Bearer '+connection.token);
   const value=route.request().postDataJSON();return route.fulfill({contentType:'application/json',headers,body:JSON.stringify({accepted:true,state:'database-saved',event_id:value.payload.event_id,event_hash:hash(value)})});
  });
  await page.goto(pathToFileURL(path.resolve(__dirname,'../dist/ui.html')).href);
  await page.waitForFunction(()=>window.__statsAcked>0);assert.equal([...records.values()].filter(valid).length,0);
  assert.equal(await page.getByRole('button',{name:'Статистика',exact:true}).count(),0);
  if(process.env.APOLLO_QA_DIR){fs.mkdirSync(process.env.APOLLO_QA_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.APOLLO_QA_DIR,'plugin-main-800.png'),fullPage:true});}
  await page.getByRole('button',{name:'Открыть настройки Apollo'}).click();await page.getByRole('dialog',{name:'Настройки Apollo',exact:true}).getByRole('button',{name:/Статистика/}).click();
  const dialog=page.getByRole('dialog',{name:'Статистика Apollo',exact:true});await dialog.waitFor();assert.equal(await dialog.locator('input').count(),0);await dialog.getByText('Автоматическая отправка включена.',{exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=800));
  if(process.env.APOLLO_QA_DIR)await page.screenshot({path:path.join(process.env.APOLLO_QA_DIR,'plugin-statistics-800.png'),fullPage:true});
  await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});assert.equal(await page.getByRole('button',{name:'Открыть настройки Apollo'}).evaluate(e=>e===document.activeElement),true);
  for (const width of [400,800]) {
   await page.setViewportSize({width,height:700});
   const openKeys=async()=>{
    await page.getByRole('button',{name:'Открыть настройки Apollo'}).click();
    await page.getByRole('button',{name:'Ключи Alfa Hub'}).click();
    const keys=page.getByRole('dialog',{name:'Ключи Alfa Hub'});
    await keys.getByLabel('Ключ DEV').waitFor();
    return keys;
   };
   const keys=await openKeys();
   await keys.getByLabel('Ключ DEV').fill('fixture-dev');
   await keys.getByLabel('Ключ PROD').fill('fixture-prod');
   assert.equal(await keys.getByLabel('Ключ DEV').getAttribute('type'),'password');
   await keys.getByRole('button',{name:'Сохранить'}).click();
   await keys.waitFor({state:'hidden'});
   await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Открыть настройки Apollo');
   const reopened=await openKeys();
   await reopened.getByLabel('Ключ PROD').fill('unsaved');
   assert.equal(await reopened.getByLabel('Ключ DEV').inputValue(),'fixture-dev');
   assert.equal(await reopened.evaluate(e=>e.getBoundingClientRect().width<=window.innerWidth&&e.scrollWidth<=e.clientWidth),true);
   await reopened.getByRole('button',{name:'Отменить'}).click();
   await reopened.waitFor({state:'hidden'});
   const afterCancel=await openKeys();
   await afterCancel.getByRole('button',{name:'Сохранить'}).waitFor();
   assert.equal(records.get('apollo.alfa-hub.keys').prod,'fixture-prod');
   await page.keyboard.press('Escape');
   await afterCancel.waitFor({state:'hidden'});
  }
  assert.deepEqual(errors,[]);console.info(JSON.stringify({result:'PASS',width:800,checks:['automatic delivery without Proxy','no primary statistics button','diagnostics in settings','no code input','keyboard close/focus','no overflow','no page errors'],synthetic:true}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
