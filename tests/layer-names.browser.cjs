// Built UI + actual native naming bridge + actual HTTP planner route. Owned data and stub agent only.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {createLayerNamesBridge}=require('../src/skills/layer-names/native');
const compatibility=require('../src/compatibility-requirements.json');
const proxy=process.env.APOLLO_PROXY_TEST_ROOT || path.resolve(__dirname,'../../../services/apollo-proxy');
const express=require(path.join(proxy,'node_modules/express'));
const {mountLayerNameRoutes}=require(path.join(proxy,'src/skills/layer-names'));
async function run(){
  const output=process.env.DESIGN_CHECK_QA_ROOT;if(!output)throw Error('Set DESIGN_CHECK_QA_ROOT to a private output directory.');
  fs.mkdirSync(output,{recursive:true});
  const errors=[],requests=[],checks=[],rowCount=15;let mode='plan',release=null,planCalls=0;
  const app=express(),frameCalls=[],attachments=[];
  require(path.join(proxy,'src/front-review/routes')).mount(app,{
    provider:'codex',model:'gpt-5.6-sol',binary:process.execPath,
    invoke:async({prompt,format,images,requireImageReads})=>{
      assert.equal(format.name,'front_review_screen_names');
      const input=JSON.parse(prompt.split('\n').at(-1));
      frameCalls.push(input);
      attachments.push({images,requireImageReads});
      return {names:input.screens.map((s,i)=>({screenId:s.id,name:['Выбор товара','Проверка заказа'][i]})).reverse()};
    }
  });
  app.use(express.json());
  const runner=mountLayerNameRoutes(app,{apolloRoot:path.resolve(__dirname,'..'),plan:async(prompt,schema,meta)=>{
    planCalls++;
    const overview=JSON.parse(prompt.split('\nOVERVIEW=').at(-1));
    if(mode==='wait')await new Promise((resolve,reject)=>{release=resolve;meta.signal.addEventListener('abort',()=>reject(Object.assign(Error('cancelled'),{code:'CLI_CANCELLED'})),{once:true});});
    if(mode==='error')throw Error('Owned provider error');
    if(mode==='empty')return{action:'finish',nodeIds:[],changes:[]};
    const nodes=overview.nodes.filter(n=>/^Frame|^Optional/.test(n.oldName));
    return{action:'finish',nodeIds:[],changes:nodes.map((n,i)=>({nodeId:n.nodeId,oldName:n.oldName,newName:i<5?'Секция '+(i+1):'Дополнительная секция '+(i+1),reason:'Назначение подтверждено заголовком внутри секции.',category:i<5?'recommended':'optional'}))};
  }});
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.CHROME_PATH});
  let page;
  try{
    page=await browser.newPage({viewport:{width:800,height:860}});page.on('pageerror',e=>errors.push(e.message));
    const document={id:'document',type:'DOCUMENT'},canvas={id:'page',name:'Page',type:'PAGE',parent:document,selection:[]};
    const root={id:'root',type:'FRAME',name:'Заявка',parent:canvas,children:[],visible:true,locked:false};
    for(let i=0;i<rowCount;i++){const n={id:'n'+i,type:'FRAME',name:i<5?'Frame '+i:'Optional '+i,parent:root,children:[],visible:true,locked:false,x:0,y:i*60,width:600,height:48};
      n.children.push({id:'t'+i,type:'TEXT',name:'Заголовок '+i,characters:'Раздел заявки '+i,autoRename:true,parent:n,children:[],visible:true,locked:false});root.children.push(n);}
    canvas.selection=[root];const pending=new Map();
    page.setDefaultTimeout(10000);
    const native=createLayerNamesBridge({api:{currentPage:canvas,base64Encode:bytes=>Buffer.from(bytes).toString('base64'),viewport:{scrollAndZoomIntoView:()=>{}},commitUndo:()=>{}},observer:()=>({status:'available',scope:'current-page-nodechange',pageId:canvas.id,cleanup:'confirmed'}),hash:v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex'),post:m=>{pending.get(m.requestId)(m);pending.delete(m.requestId);}});
    await page.exposeFunction('nativeRequest',m=>{
      requests.push(m);
      if(m.type==='apollo-resource-request')return {type:'apollo-resource-result',requestId:m.requestId,buildId:m.buildId};
      if(m.type==='layer-names-request'||m.type==='layer-names-batch-request')return new Promise(resolve=>{pending.set(m.requestId,resolve);native.accept(m);});
      if(m.type==='design-check-ui-request')return{type:'design-check-ui-result',schemaVersion:m.schemaVersion,requestId:m.requestId,operation:m.operation,result:null};
      return null;
    });
    await page.addInitScript(()=>{window.emitPlugin=data=>window.dispatchEvent(new MessageEvent('message',{source:window,data:{pluginMessage:data}}));parent.postMessage=value=>{void window.nativeRequest(value.pluginMessage).then(reply=>{if(reply)window.emitPlugin(reply);});};});
    await page.route(/^https?:/,route=>route.abort());
    await page.route(/^http:\/\/localhost:3001\/(skills\/layer-names\/|v1\/front-review\/screen-names)/,async route=>{if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST'}});const url=new URL(route.request().url()),response=await route.fetch({url:origin+url.pathname+url.search});await route.fulfill({response,headers:{...response.headers(),'Access-Control-Allow-Origin':'*'}});});
    await page.route('http://localhost:3001/health',route=>route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{ok:true,proxy:{version:compatibility.minProxyVersion},compatibility:{protocolVersion:compatibility.protocolVersion,data:{state:'ready',version:'a'.repeat(64),schemaVersion:compatibility.dataSchemaVersion,profileVersion:compatibility.dataProfiles.at(-1),deliveryProfile:compatibility.deliveryProfile,generatedAt:'2026-11-18T00:00:00Z'}}}}));
    await page.goto(pathToFileURL(path.resolve(__dirname,'../dist/ui.html')).href);
    await page.evaluate(()=>document.fonts.ready);
    await page.locator('#design-check-root[aria-busy="false"]').waitFor();
    await page.getByRole('button',{name:'Тулзы',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'Тулзы',exact:true}).getAttribute('aria-pressed'),'true');
    assert.deepEqual(await page.getByRole('navigation',{name:'Разделы Apollo'}).getByRole('button').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),['Проверка','Открыть чат с Apollo','Тулзы']);
    await page.getByRole('button',{name:'Тулзы',exact:true}).evaluate(node=>Promise.all(node.getAnimations({subtree:true}).map(animation=>animation.finished)));
    assert.equal(await page.getByRole('button',{name:'Тулзы',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await page.getByRole('button',{name:'Переименовать слои и фреймы',exact:true}).isEnabled(),true);
    await page.getByRole('button',{name:'Переименовать слои и фреймы',exact:true}).click();
    assert.equal(await page.getByRole('dialog').count(),1);assert.equal(planCalls,0);
    assert.equal(await page.getByRole('button',{name:'Проверить названия',exact:true}).isDisabled(),true);
    assert.equal(await page.getByRole('dialog').locator('.apollo-skill-scope-name').textContent(),'Выбери область и запусти проверку');
    await page.getByRole('button',{name:'Закрыть навык',exact:true}).click();
    await page.screenshot({animations:'disabled',path:path.join(output,'skills-no-selection.png')});checks.push('navigation and selection-empty state');
    await page.evaluate(()=>window.emitPlugin({type:'selection',pageId:'page',valid:true,id:'root',name:'Заявка'}));
    const card=page.getByRole('button',{name:'Переименовать слои и фреймы',exact:true});
    assert.equal(await card.isEnabled(),true);const bounds=await card.boundingBox(),catalog=page.locator('.apollo-skills-catalog');
    const catalogBox=await catalog.boundingBox(),catalogTop=await catalog.evaluate(n=>parseFloat(getComputedStyle(n).paddingTop));
    assert.equal(bounds.x,28);assert.equal(bounds.y,catalogBox.y+catalogTop,'card uses the unchanged catalogue padding below the current shell');assert.equal(bounds.width,367);assert.equal(bounds.height,200);
    await page.screenshot({animations:'disabled',path:path.join(output,'skills-card.png')});checks.push('card matches Figma bounds');
    mode='wait';await card.click();assert.equal(planCalls,0);
    const idle=page.getByRole('dialog').locator('.apollo-shared-stage.is-idle');
    assert.equal(await idle.locator('.apollo-shared-stage-copy>p').textContent(),'Предложу понятные названия по содержимому слоёв, а ты выберешь, какие применить');
    const scopeHint=idle.locator('.apollo-skill-scope-name'),start=page.getByRole('button',{name:'Проверить названия',exact:true});
    assert.equal(await scopeHint.textContent(),'Заявка');
    const choose=async(name,id='root',valid=true)=>page.evaluate(message=>window.emitPlugin(message),{type:'selection',pageId:'page',id,name,valid});
    await choose('Другое имя');await scopeHint.getByText('Другое имя',{exact:true}).waitFor();assert.equal(await start.isEnabled(),true);
    await choose('','',false);await scopeHint.getByText('Выбери область и запусти проверку',{exact:true}).waitFor();assert.equal(await start.isDisabled(),true);await start.evaluate(button=>button.click());assert.equal(planCalls,0);
    await choose('');await scopeHint.getByText('Выбранная область',{exact:true}).waitFor();assert.equal(await start.isEnabled(),true);
    const longName='ДлинноеНазваниеОбласти'.repeat(80);await choose(longName);await scopeHint.getByText(longName,{exact:true}).waitFor();assert.equal(await scopeHint.getAttribute('title'),longName);assert.equal(await scopeHint.evaluate(node=>node.scrollWidth>node.clientWidth),true);
    await choose('Заявка');await scopeHint.getByText('Заявка',{exact:true}).waitFor();assert.equal(planCalls,0);
    assert.deepEqual(await idle.boundingBox(),{x:36,y:298,width:728,height:268});
    await page.screenshot({animations:'disabled',path:path.join(output,'skills-idle.png')});
    await page.getByRole('button',{name:'Проверить названия',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.apollo-shared-stage-copy>p')?.textContent==='Ожидаем события от агента…'||document.querySelector('[role=alert]'));assert.equal(await page.locator('.apollo-shared-stage-copy>p').textContent(),'Ожидаем события от агента…');
    {const deadline=Date.now()+4000;while(!release&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));assert.ok(release,'test planner did not start');}
    const back=page.getByRole('button',{name:'Закрыть навык',exact:true}),footer=page.locator('footer[aria-label="Действия навыка"]');
    assert.equal(await back.count(),1,'Skill opens in a modal over the catalogue');
    assert.equal(await footer.getByRole('button',{name:'Остановить',exact:true}).isEnabled(),true);
    const runningCalls=planCalls;await back.click();await card.waitFor();assert.equal(await card.isEnabled(),true);
    await page.waitForFunction(()=>document.activeElement?.classList.contains('apollo-skill-card'));
    await card.click();await page.waitForFunction(()=>document.querySelector('.apollo-shared-stage-copy>p')?.textContent==='Ожидаем события от агента…'||document.querySelector('[role=alert]'));assert.equal(await page.locator('.apollo-shared-stage-copy>p').textContent(),'Ожидаем события от агента…');assert.equal(planCalls,runningCalls);
    assert.equal(await page.getByRole('dialog').locator('.apollo-shared-stage>img').count(),1);const stageMetrics=await back.evaluate(button=>{const image=button.querySelector('img'),rect=n=>{const r=n.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};};return{close:rect(button),icon:rect(image),iconLoaded:image.complete&&image.naturalWidth>0,iconVisibility:getComputedStyle(image).visibility,iconOpacity:getComputedStyle(image).opacity};});fs.writeFileSync(path.join(output,'stage-metrics.json'),JSON.stringify(stageMetrics,null,2)+'\n');assert.equal(stageMetrics.close.width,40);assert.equal(stageMetrics.icon.width,16);assert(stageMetrics.iconLoaded);await page.screenshot({animations:'disabled',path:path.join(output,'skills-planning.png')});checks.push('mascot, current stage and modal reopen preserve an ongoing request');release();
    const rowBoxes=page.locator('tbody').getByRole('checkbox'),allBox=page.getByRole('checkbox',{name:'Выбрать все предложения',exact:true});await rowBoxes.first().waitFor();
    assert.ok(requests.some(r=>r.type==='layer-names-request' && r.operation==='read'));checks.push('bounded native context is prepared before the final plan');
    assert.equal(await rowBoxes.count(),rowCount);assert.equal(await rowBoxes.evaluateAll(nodes=>nodes.filter(n=>n.checked).length),5);
    assert.equal(await allBox.evaluate(n=>n.indeterminate),true);await allBox.focus();await page.keyboard.press('Space');assert.equal(await rowBoxes.evaluateAll(nodes=>nodes.every(n=>n.checked)),true);await page.keyboard.press('Space');assert.equal(await rowBoxes.evaluateAll(nodes=>nodes.every(n=>!n.checked)),true);for(let i=0;i<5;i++)await rowBoxes.nth(i).check();checks.push('keyboard select-all supports mixed/all/none without applying names');
    await rowBoxes.last().focus();await page.keyboard.press('Space');assert.equal(await rowBoxes.last().isChecked(),true);await page.keyboard.press('Space');
    await rowBoxes.first().uncheck();const previewCalls=planCalls;await back.click();await card.click();
    assert.equal(await rowBoxes.first().isChecked(),false);assert.equal(planCalls,previewCalls);
    await rowBoxes.first().check();
    await back.click();await page.getByRole('button',{name:'Проверка',exact:true}).click();await page.getByRole('button',{name:'Тулзы',exact:true}).click();await card.click();assert.equal(await rowBoxes.count(),rowCount);
    assert.deepEqual(await page.getByRole('columnheader').allTextContents(),['Было','Стало','Почему']);
    const results=page.getByRole('main',{name:'Результат навыка «Переименовать слои и фреймы»'});
    async function centeredResult(){
      const status=results.locator('.apollo-rename-result');
      await status.waitFor();
      const dialog=await page.getByRole('dialog').boundingBox();
      for(const selector of ['.apollo-mascot.quality-clean','h3','p']){
        const node=status.locator(selector),box=await node.boundingBox();
        assert.ok(Math.abs(box.x+box.width/2-dialog.x-dialog.width/2)<1,selector+' is centered');
        if(selector!=='.apollo-mascot.quality-clean')assert.equal(await node.evaluate(n=>getComputedStyle(n).textAlign),'center');
      }
      const copy=await status.boundingBox(),area=await results.boundingBox();
      assert.ok((await results.getByRole('table').boundingBox()).y>copy.y+copy.height);
      assert.ok(area.y+area.height<=(await footer.boundingBox()).y);
    }
    async function pinnedActions(){
      const before=await footer.boundingBox();assert.ok(before&&before.y+before.height<=page.viewportSize().height-8);
      assert.equal(await results.evaluate(n=>n.scrollHeight>n.clientHeight),true);
      await results.evaluate(n=>{n.scrollTop=n.scrollHeight;});
      assert.deepEqual(await footer.boundingBox(),before);
      const last=await results.locator('tbody tr').last().boundingBox();assert.ok(last.y+last.height<=before.y);
      for(const button of await footer.getByRole('button').all()){const b=await button.boundingBox();assert.ok(b.y>=before.y&&b.y+b.height<=before.y+before.height&&b.x+b.width<=page.viewportSize().width);}
      await results.evaluate(n=>{n.scrollTop=0;});
    }
    await pinnedActions();checks.push('long result scrolls independently of the bottom action panel');
    await page.screenshot({animations:'disabled',path:path.join(output,'skills-preview.png')});checks.push('preview, keyboard choices and navigation persistence');
    await footer.getByRole('button',{name:'Переименовать выбранные слои: 5',exact:true}).click();await page.getByRole('heading',{name:'Переименовано слоёв: 5'}).waitFor();
    assert.deepEqual(root.children.slice(0,5).map(n=>n.name),['Секция 1','Секция 2','Секция 3','Секция 4','Секция 5']);assert.ok(root.children.slice(5).every((n,i)=>n.name==='Optional '+(i+5)));
    const completedCalls=planCalls;await back.click();await card.click();await page.getByRole('heading',{name:'Переименовано слоёв: 5'}).waitFor();assert.equal(planCalls,completedCalls);checks.push('completed result survives return to the skill catalogue');
    await centeredResult();
    assert.equal(await footer.getByRole('button',{name:'Сохранить отчёт',exact:true}).count(),0);await page.screenshot({animations:'disabled',path:path.join(output,'skills-done.png')});checks.push('five selected names applied, optional untouched, no report action');
    await page.getByRole('button',{name:'Вернуть прежние названия',exact:true}).click();await page.getByRole('heading',{name:'Прежние названия возвращены'}).waitFor();assert.equal(root.children[0].name,'Frame 0');checks.push('guarded undo');
    mode='empty';await page.getByRole('button',{name:'Новая проверка',exact:true}).click();await page.getByRole('dialog').getByRole('status').filter({hasText:'Названия в порядке'}).waitFor();await page.screenshot({animations:'disabled',path:path.join(output,'skills-empty.png')});checks.push('empty result');
    mode='plan';await page.getByRole('button',{name:'Новая проверка',exact:true}).click();await rowBoxes.first().waitFor();
    root.children[0].children[0].characters='Changed semantic heading';await page.getByRole('button',{name:'Переименовать выбранные слои: 5',exact:true}).click();await page.getByRole('alert').filter({hasText:'Макет изменился'}).waitFor();
    assert.equal(root.children[0].name,'Frame 0');await page.screenshot({animations:'disabled',path:path.join(output,'skills-stale.png')});checks.push('stale context rejected with zero writes');
    mode='error';await page.getByRole('button',{name:'Повторить проверку',exact:true}).click();await page.getByRole('alert').filter({hasText:'Проверьте подключение'}).waitFor();await page.screenshot({animations:'disabled',path:path.join(output,'skills-error.png')});checks.push('provider error and retry');
    mode='plan';await page.getByRole('button',{name:'Повторить проверку',exact:true}).click();await rowBoxes.first().waitFor();
    mode='wait';release=null;await page.getByRole('button',{name:'Новая проверка',exact:true}).click();{const deadline=Date.now()+4000;while(!release&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));assert.ok(release,'test planner did not start');}await footer.getByRole('button',{name:'Остановить',exact:true}).click();await footer.getByRole('button',{name:'Проверить названия',exact:true}).waitFor();assert.equal(await page.getByRole('dialog').count(),1);checks.push('Stop returns to idle without closing the modal');
    const button=name=>page.getByRole('button',{name,exact:true});
    const frames=root.children.slice(0,3);
    frames[0].children[0].characters='Каталог товаров';frames[1].children[0].characters='Оформление заказа';
    frames[2].name='Заказ отправлен';canvas.selection=frames;
    const screenshots=await page.evaluate(titles=>titles.map((title,i)=>{
      const canvas=document.createElement('canvas');canvas.width=640;canvas.height=400;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,640,400);
      ctx.fillStyle='#232326';ctx.font='bold 32px sans-serif';ctx.fillText(title,32,60);
      ctx.fillStyle='#f2f3f5';ctx.fillRect(32,100,576,64);ctx.fillRect(32,176,576,64);
      ctx.fillStyle='#232326';ctx.font='24px sans-serif';ctx.fillText('Кофе в зёрнах',48,140);ctx.fillText('Бумажные фильтры',48,216);
      ctx.fillStyle='#222226';ctx.fillRect(32,304,576,64);
      ctx.fillStyle='#fff';ctx.fillText(['В корзину','Оформить','К заказам'][i],48,345);
      return canvas.toDataURL('image/png');
    }),['Каталог товаров','Оформление заказа','Заказ отправлен']);
    frames.forEach((frame,i)=>Object.assign(frame,{width:640,height:400,
      exportAsync:async()=>Buffer.from(screenshots[i].split(',')[1],'base64')}));
    await choose('Три экрана','n0,n1,n2');await button('Фреймы').click();
    await page.screenshot({animations:'disabled',path:path.join(output,'frames-idle.png')});
    const beforeCalls=planCalls;
    await start.click();
    const firstEdit=page.getByRole('textbox',{name:'Новое имя фрейма 1'});
    await firstEdit.waitFor();assert.equal(await firstEdit.inputValue(),'Каталог товаров');
    assert.equal(planCalls,beforeCalls);assert.equal(frameCalls.length,0);
    await firstEdit.fill('Заказ отправлен');assert.equal(await button('Переименовать выбранные фреймы: 2').isDisabled(),true);
    await firstEdit.fill('Витрина');await rowBoxes.last().uncheck();
    await button('Переименовать выбранные фреймы: 1').click();await button('Вернуть прежние названия').waitFor();
    assert.deepEqual(frames.map(f=>f.name),['Витрина','Frame 1','Заказ отправлен']);
    await button('Вернуть прежние названия').click();await page.getByRole('heading',{name:'Прежние названия возвращены'}).waitFor();
    assert.equal(frames[0].name,'Frame 0');checks.push('frames local scan, conflict, edit, selective apply and undo without agent');
    await button('Новая проверка').click();await firstEdit.waitFor();
    await page.screenshot({animations:'disabled',path:path.join(output,'frames-local.png')});
    const images=page.locator('.apollo-frame-image img');
    await button('Умные названия').click();await images.nth(1).waitFor();
    await button('Все фреймы · 3').click();await images.nth(2).waitFor();
    await button('Из проверки · 2').click();await images.nth(1).waitFor();assert.equal(frameCalls.length,0);
    const previews=await images.evaluateAll(list=>list.map(img=>img.src));
    assert.deepEqual(previews,screenshots.slice(0,2));
    const previewNames=page.locator('.apollo-frame-request li strong');
    assert.deepEqual(await previewNames.allTextContents(),['Frame 0','Frame 1']);
    await button('Увеличить скриншот «Frame 0»').press('Enter');
    assert.ok((await images.first().boundingBox()).width>600);
    await button('Уменьшить скриншот «Frame 0»').click();
    await results.evaluate(n=>{n.scrollTop=0;});
    await page.screenshot({animations:'disabled',path:path.join(output,'frames-confirm.png')});
    await button('Отправить с PNG · 2').click();await firstEdit.waitFor();
    assert.equal(attachments[0].requireImageReads,true);
    assert.deepEqual(attachments[0].images,previews.map((url,i)=>({id:'s'+(i+1),url})));
    assert.equal(await firstEdit.inputValue(),'Выбор товара');
    assert.equal(frameCalls.length,1);assert.deepEqual(frameCalls[0].contextNames,['Заказ отправлен']);
    assert.equal(frames[0].name,'Frame 0');assert.equal(await footer.evaluate(n=>n.getBoundingClientRect().height<100),true);
    await page.screenshot({animations:'disabled',path:path.join(output,'frames-agent.png')});
    await button('Переименовать выбранные фреймы: 2').click();await button('Вернуть прежние названия').waitFor();
    assert.deepEqual(frames.map(f=>f.name),['Выбор товара','Проверка заказа','Заказ отправлен']);
    await centeredResult();
    await page.screenshot({animations:'disabled',path:path.join(output,'frames-done.png')});
    checks.push('two reviewed PNGs via Proxy routes with stub agent, reordered reply and text-only context','centered success, table below and actions clear in both modes');
    canvas.selection=[frames[0]];await choose('Выбор товара','n0');
    await button('Новая проверка').click();await idle.getByText('Названия в порядке').waitFor();
    await button('Умные названия').click();await images.first().waitFor();
    assert.equal(await button('Отправить с PNG · 1').isEnabled(),true);
    assert.equal(await results.getByRole('alert').count(),0);
    assert.equal(await results.getByRole('group',{name:'Какие фреймы отправить'}).count(),0);
    await page.screenshot({animations:'disabled',path:path.join(output,'frames-single.png')});
    await button('Только текст').click();assert.equal(await images.count(),0);assert.equal(frameCalls.length,1);
    await button('Отправить текст · 1').click();await idle.getByText('Агент оставил названия без изменений').waitFor();
    assert.equal(frameCalls.length,2);assert.equal(attachments[1].images,undefined);assert.equal(attachments[1].requireImageReads,undefined);
    checks.push('unique single frame opens directly without a zero target or warning, explicit text-only consent omits all PNGs');
    frames[0].exportAsync=async()=>Buffer.from(screenshots[0].split(',')[1],'base64').subarray(0,33);
    await button('Умные названия').click();await results.getByRole('alert').filter({hasText:'Не удалось открыть PNG'}).waitFor();
    assert.equal(await button('Отправить с PNG · 1').isDisabled(),true);
    await button('Только текст').click();assert.equal(await button('Отправить текст · 1').isEnabled(),true);
    await button('Назад').click();assert.equal(frameCalls.length,2);
    checks.push('corrupt PNG blocks submission, manual text option and Back remain available');
    const section={id:'section',type:'SECTION',name:'Покупка',parent:canvas,children:frames.slice(0,2),visible:true,locked:false};
    const settings=[[{format:'PNG',suffix:'',constraint:{type:'SCALE',value:1}}],[{format:'SVG',suffix:'-asset'}]];
    section.children.forEach((screen,i)=>Object.assign(screen,{parent:section,name:'Frame '+i,layoutMode:'VERTICAL',
      exportSettings:structuredClone(settings[i]),exportAsync:async options=>{
        assert.equal(options.format,'PNG');return Buffer.from(screenshots[i].split(',')[1],'base64');
      }}));
    canvas.selection=[section];await choose(section.name,section.id);
    await button('Новая проверка').click();await firstEdit.waitFor();
    async function checkExportRows(){
      assert.equal(await rowBoxes.count(),2);
      assert.ok(await rowBoxes.evaluateAll(boxes=>boxes.every(b=>b.checked && !b.hasAttribute('aria-describedby'))));
      assert.doesNotMatch(await results.innerText(),/экспорт|имя файла|Необязательно/i);
      assert.equal(await button('Переименовать выбранные фреймы: 2').isEnabled(),true);
    }
    await checkExportRows();
    await button('Умные названия').click();await images.nth(1).waitFor();
    assert.deepEqual(await images.evaluateAll(list=>list.map(img=>img.src)),screenshots.slice(0,2));
    assert.equal(frameCalls.length,2);
    await button('Отправить с PNG · 2').click();await firstEdit.waitFor();
    assert.equal(frameCalls.length,3);assert.deepEqual(attachments[2].images.map(i=>i.url),screenshots.slice(0,2));
    await checkExportRows();
    await page.screenshot({animations:'disabled',path:path.join(output,'frames-export.png')});
    await button('Переименовать выбранные фреймы: 2').click();
    await button('Вернуть прежние названия').waitFor();
    assert.deepEqual(section.children.map(f=>f.name),['Выбор товара','Проверка заказа']);
    await button('Вернуть прежние названия').click();await page.getByRole('heading',{name:'Прежние названия возвращены'}).waitFor();
    assert.deepEqual(section.children.map(f=>f.name),['Frame 0','Frame 1']);
    assert.deepEqual(section.children.map(f=>f.exportSettings),settings);
    checks.push('section with PNG and SVG exports: ordinary recommendations, no export warning, both PNG previews, apply and undo');
    const shop=frames[0],hero=shop.children[0];
    shop.name='[D] ShopPage';canvas.selection=[shop];await choose(shop.name,shop.id);
    Object.assign(hero,{name:'value',y:30,fontSize:32});
    shop.children.unshift({id:'subheading',type:'TEXT',name:'Title',characters:'Популярные товары',fontSize:22,y:180,
      parent:shop,visible:true,locked:false,autoRename:true});
    await button('Новая проверка').click();await idle.getByText('Названия в порядке').waitFor();
    await button('Умные названия').click();await images.first().waitFor();
    const checkNames=async()=>{
      assert.deepEqual(await previewNames.allTextContents(),[shop.name]);
      assert.match(await results.innerText(),/Заголовок · Каталог товаров/);
      assert.doesNotMatch(await results.innerText(),/Популярные товары/);
    };
    await checkNames();
    assert.equal(await images.first().getAttribute('alt'),'Скриншот «[D] ShopPage»');
    assert.equal(await button('Увеличить скриншот «[D] ShopPage»').count(),1);
    await page.screenshot({animations:'disabled',path:path.join(output,'frames-heading.png')});
    await button('Только текст').click();await checkNames();assert.equal(frameCalls.length,3);
    await button('Отправить текст · 1').click();await firstEdit.waitFor();
    assert.equal(frameCalls[3].screens[0].name,'Каталог товаров');
    assert.ok(!JSON.stringify(frameCalls[3]).includes('ShopPage'));
    assert.equal(shop.name,'[D] ShopPage');assert.equal(await rowBoxes.first().isChecked(),false);
    checks.push('current Figma name, independent heading and accessible image labels in PNG and text preview');
    shop.name='   ';shop.children=[];await button('Новая проверка').click();
    await page.getByRole('button',{name:'Без названия',exact:true}).waitFor();
    await button('Умные названия').click();await images.first().waitFor();
    assert.deepEqual(await previewNames.allTextContents(),['Без названия']);
    assert.match(await results.innerText(),/Подпись для агента · Экран 01/);
    assert.equal(frameCalls.length,4);
    checks.push('empty frame name is separate from the numbered fallback label');
    assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'summary.json'),JSON.stringify({checks,errors,requests:requests.filter(r=>r.type==='layer-names-request').map(r=>r.operation),liveFigma:false,realAgent:false},null,2)+'\n');
    console.log(JSON.stringify({checks,errors,liveFigma:false,realAgent:false}));
  }catch(error){if(page){fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({error:String(error),body:await page.locator('body').innerText(),requests,planCalls,errors},null,2));await page.screenshot({path:path.join(output,'failure.png')});}throw error;}finally{release?.();await browser.close();server.closeIdleConnections?.();await new Promise(resolve=>server.close(resolve));}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
