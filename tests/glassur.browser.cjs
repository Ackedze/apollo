// Built Apollo + actual native migration, with optional geometry parity against the original Glassur.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {fixture}=require('./glassur/native-fixture.cjs');
const title='Заменить на Liquid Glass';
async function measureProps(dialog){return dialog.evaluate(element=>{
 const style=getComputedStyle(element),form=element.querySelector('form'),footer=element.querySelector('.apollo-glassur-dialog-actions,.dialog-actions'),header=element.querySelector('header,.dialog-head');
 const rectangle=e=>{const r=e.getBoundingClientRect();return [r.width,r.height].map(v=>Math.round(v*100)/100);};
 const labels=Array.from(form.children).map(row=>{const s=getComputedStyle(row);return [s.fontSize,s.lineHeight,s.fontWeight,s.letterSpacing,s.gap];});
 const switches=Array.from(form.querySelectorAll('[role=switch]')).map(e=>({size:rectangle(e),radius:getComputedStyle(e).borderRadius,knob:[getComputedStyle(e,'::after').width,getComputedStyle(e,'::after').height]}));
 const select=form.querySelector('[aria-haspopup=listbox]'),selectStyle=getComputedStyle(select),menu=element.querySelector('[role=listbox]'),menuStyle=getComputedStyle(menu);
 return {size:rectangle(element),padding:style.padding,radius:style.borderRadius,headerMargin:getComputedStyle(header).marginBottom,formGap:getComputedStyle(form).gap,footerMargin:getComputedStyle(footer).marginTop,
  labels,switches,select:{size:rectangle(select),font:selectStyle.fontSize,line:selectStyle.lineHeight,padding:selectStyle.padding,radius:selectStyle.borderRadius},menu:{width:rectangle(menu)[0],maxHeight:menuStyle.maxHeight,padding:menuStyle.padding,radius:menuStyle.borderRadius,font:getComputedStyle(menu.querySelector('[role=option]')).fontSize}};
 });}
(async()=>{
 const output=process.env.DESIGN_CHECK_QA_ROOT;if(!output)throw Error('Set DESIGN_CHECK_QA_ROOT');fs.mkdirSync(output,{recursive:true});
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
 try{
  const page=await browser.newPage({viewport:{width:800,height:900}}),errors=[],sent=[];page.on('pageerror',e=>errors.push(e.message));
  let deliveries=Promise.resolve();const f=fixture(message=>{deliveries=deliveries.then(()=>page.evaluate(m=>window.emitPlugin(m),message));});
  await page.exposeFunction('nativeRequest',message=>{sent.push(message);if(f.bridge.accept(message))return null;if(message.type==='design-check-ui-request')return {type:'design-check-ui-result',schemaVersion:message.schemaVersion,requestId:message.requestId,operation:message.operation,result:null};return null;});
  await page.addInitScript(()=>{window.emitPlugin=data=>window.dispatchEvent(new MessageEvent('message',{source:window,data:{pluginMessage:data}}));parent.postMessage=value=>{void window.nativeRequest(value.pluginMessage).then(reply=>{if(reply)window.emitPlugin(reply);});};});
  await page.route(/^https?:/,r=>r.abort());
  await page.goto(pathToFileURL(path.resolve(__dirname,'../dist/ui.html')).href);await page.evaluate(()=>document.fonts.ready);
  await page.getByRole('button',{name:'Тулзы',exact:true}).click();const card=page.getByRole('button',{name:title,exact:true});
  assert.equal(await card.getByText('Найдёт старые компоненты и заменит их на Liquid Glass',{exact:true}).count(),1);
  await card.click();await page.getByRole('heading',{name:'Выбери iOS',exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:title,exact:true}).count(),1);assert.equal(sent.filter(m=>m.type==='glassur-request').length,0);
  await page.getByRole('button',{name:'Закрыть: '+title,exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.apollo-glassur-dialog'));
  await page.getByRole('button',{name:'Desktop',exact:true}).click();await page.getByRole('button',{name:'iOS',exact:true}).click();await card.click();
  const workspace=page.locator('.apollo-glassur-workspace');await workspace.getByRole('button',{name:'Проверить',exact:true}).click();
  await workspace.getByRole('heading',{name:/Готовы к замене/}).waitFor();assert.equal(f.imports.length,0);assert.equal(f.swaps.length,0);assert.equal(await page.locator('.apollo-glassur-row').count(),7);
  assert.equal(await page.getByText('Настроить замену',{exact:true}).count(),0);assert.equal(await workspace.getByRole('button',{name:'Настроить',exact:true}).count(),0);
  await page.screenshot({path:path.join(output,'glassur-preview-800.png'),animations:'disabled'});
  await workspace.getByRole('button',{name:'Найти в макете',exact:true}).nth(1).click();f.select(true);
  await page.getByRole('heading',{name:'Проверить другой макет?',exact:true}).waitFor();await page.getByRole('button',{name:'Остаться',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.apollo-glassur-confirm'));
  const toggle=workspace.locator('.apollo-glassur-row').filter({hasText:'(n)Toggle'}).first();await toggle.getByRole('button',{name:'Выбрать',exact:true}).click();
  let picker=page.locator('.apollo-glassur-picker');await picker.waitFor();
  assert.deepEqual(await picker.locator('.apollo-glassur-option-heading').allTextContents(),['Alert1','NavBar2','Keyboard1','Segmented Control1','TabBar3','Toggle1','ResultScreen1']);
  assert.equal(await picker.locator('form,select,[role=switch]').count(),0,'component picker has no properties or migration form');
  const search=picker.getByRole('searchbox',{name:'Поиск компонента'});await search.fill('несуществующее');await picker.getByText('Ничего не нашлось. Попробуй другое название.',{exact:true}).waitFor();await picker.getByRole('button',{name:'Очистить поиск'}).click();assert.equal(await search.evaluate(e=>document.activeElement===e),true);
  await picker.getByRole('button',{name:'(n)Toggle',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.apollo-glassur-picker'));
  await toggle.getByRole('button',{name:'Изменить пропсы',exact:true}).click();let props=page.locator('.apollo-glassur-props');await props.waitFor();
  assert.equal(await props.getByRole('heading',{name:'Настройки компонента',exact:true}).count(),1);assert.equal(await props.getByRole('searchbox').count(),0);assert.equal(await props.locator('select').count(),0);
  const selectedSwitch=props.getByRole('switch',{name:'IsSelected',exact:true});assert.equal(await selectedSwitch.getAttribute('aria-checked'),'true');await selectedSwitch.click();assert.equal(await selectedSwitch.getAttribute('aria-checked'),'false');await selectedSwitch.click();
  const dimensions=await selectedSwitch.evaluate(e=>{const r=e.getBoundingClientRect();return [r.width,r.height];});assert.deepEqual(dimensions,[64,28]);
  await props.screenshot({path:path.join(output,'glassur-toggle-props.png'),animations:'disabled'});assert.equal(f.swaps.length,0);
  await props.getByRole('button',{name:'Применить',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.apollo-glassur-props'));
  const toast=workspace.locator('.apollo-glassur-row').filter({hasText:'(n)Toast'});await toast.getByRole('button',{name:'Выбрать',exact:true}).click();picker=page.locator('.apollo-glassur-picker');await picker.getByRole('searchbox').fill('NavBar');
  assert.equal(await picker.locator('.apollo-glassur-choice').count(),2);await picker.getByRole('button',{name:'(n)NavBar / Default',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.apollo-glassur-picker'));
  await toast.getByText('(n)NavBar / Default',{exact:true}).waitFor();assert.equal(await workspace.getByRole('button',{name:'Заменить · 6',exact:true}).isEnabled(),true,'manual choice does not grant an unsupported recipe');
  await toast.getByRole('button',{name:'Изменить пропсы',exact:true}).click();props=page.locator('.apollo-glassur-props');await props.getByRole('button',{name:'Type',exact:true}).click();
  let menu=props.getByRole('listbox',{name:'Type',exact:true});await menu.waitFor();
  await page.waitForFunction(()=>document.getAnimations().filter(a=>Number.isFinite(a.effect.getTiming().iterations)).every(a=>['finished','idle'].includes(a.playState)));
  const geometry=await measureProps(props);fs.writeFileSync(path.join(output,'apollo-props-geometry.json'),JSON.stringify(geometry,null,2));await props.screenshot({path:path.join(output,'glassur-navbar-props-menu.png'),animations:'disabled'});
  if(process.env.GLASSUR_REFERENCE_PREVIEW){
   const reference=await browser.newPage({viewport:{width:800,height:900}});await reference.goto(pathToFileURL(process.env.GLASSUR_REFERENCE_PREVIEW).href+'?preview=1&state=preview');await reference.evaluate(()=>document.fonts.ready);
   await reference.locator('.row').filter({hasText:'NavigationBar / Default'}).getByRole('button',{name:'Изменить пропсы',exact:true}).click();const referenceProps=reference.locator('#props-dialog');await referenceProps.getByRole('button',{name:'Type',exact:true}).click();
   await reference.waitForFunction(()=>document.getAnimations().filter(a=>Number.isFinite(a.effect.getTiming().iterations)).every(a=>['finished','idle'].includes(a.playState)));const original=await measureProps(referenceProps);fs.writeFileSync(path.join(output,'original-props-geometry.json'),JSON.stringify(original,null,2));await referenceProps.screenshot({path:path.join(output,'original-navbar-props-menu.png'),animations:'disabled'});
   assert.deepEqual(geometry,original,'props geometry, typography and control dimensions match the original Glassur');await reference.close();
  }
  await menu.getByRole('option',{name:'Title',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.apollo-glassur-prop-menu'));
  assert.equal(await props.getByRole('button',{name:'Type',exact:true}).evaluate(e=>document.activeElement===e),true);assert.equal(await props.getByRole('button',{name:'Type',exact:true}).innerText(),'Title');
  await props.getByRole('button',{name:'Type',exact:true}).press('ArrowDown');menu=props.getByRole('listbox',{name:'Type',exact:true});await menu.waitFor();await page.keyboard.press('End');assert.equal(await menu.getByRole('option').last().evaluate(e=>document.activeElement===e),true);await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('.apollo-glassur-prop-menu'));assert.equal(await props.isVisible(),true);
  await props.getByRole('button',{name:'Применить',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.apollo-glassur-props'));
  await page.setViewportSize({width:440,height:780});await page.screenshot({path:path.join(output,'glassur-preview-440.png'),animations:'disabled'});
  await toast.getByRole('button',{name:'Изменить пропсы',exact:true}).click();props=page.locator('.apollo-glassur-props');await props.getByRole('button',{name:'Type',exact:true}).click();menu=props.getByRole('listbox',{name:'Type',exact:true});await menu.waitFor();
  const popup=await menu.boundingBox();assert(popup.x>=0&&popup.x+popup.width<=440&&popup.y>=0&&popup.y+popup.height<=780,JSON.stringify(popup));await page.screenshot({path:path.join(output,'glassur-props-440.png'),animations:'disabled'});await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('.apollo-glassur-prop-menu'));await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('.apollo-glassur-props'));
  await toast.getByRole('button',{name:'Выбрать',exact:true}).click();await page.locator('.apollo-glassur-picker').waitFor();await page.mouse.click(3,3);await page.waitForFunction(()=>!document.querySelector('.apollo-glassur-picker'));
  await workspace.getByRole('button',{name:'Заменить · 6',exact:true}).click();await workspace.getByRole('heading',{name:'Почти готово',exact:true}).waitFor();assert.equal(f.swaps.length,6);assert.equal(f.undos(),0);assert.equal(await page.getByText('Заменяем готовые компоненты?',{exact:true}).count(),0);
  await page.screenshot({path:path.join(output,'glassur-done-440.png'),animations:'disabled'});await workspace.getByRole('button',{name:'Назад к замене',exact:true}).click();assert.equal(await workspace.getByText('Замена выполнена',{exact:true}).count(),6);
  await page.getByRole('button',{name:'Закрыть: '+title,exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.apollo-glassur-dialog'));assert.equal(await card.evaluate(e=>document.activeElement===e),true);
  assert.deepEqual(errors,[]);console.log('Glassur source UI PASS: separate picker/props, original categories and presets, switches/dropdowns, focus and Escape, native replacement, 800/440px'+(process.env.GLASSUR_REFERENCE_PREVIEW?', original props geometry matched':''));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
