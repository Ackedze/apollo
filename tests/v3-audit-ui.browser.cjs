const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const A=path.resolve(__dirname,'..'),out=process.env.APOLLO_V3_UI_BUNDLE_ROOT;
if(!out)throw Error('APOLLO_V3_UI_BUNDLE_ROOT must name a private source fixture build.');
const req=require('../src/compatibility-requirements.json'),B='apollo.v3-audit-bridge.v1';
const corporate=(nodeId,name,revision,kind='swap-component')=>({kind:'corporateComponent',nodeId,id:nodeId,name,libraryName:'Web _ Core',
 replacementComponentKey:kind==='swap-component'?'core-'+nodeId:null,recommendation:kind==='swap-component'?name.replace('[Corporate]',''):'',
 actions:kind?[{id:nodeId+'-'+revision,kind,label:kind==='swap-component'?'Заменить':'Выбрать замену',targetName:'[D] FilterTag · Filled'}]:[]});
const capture=id=>({runId:id,dataId:'a'.repeat(64),mutationAvailable:true,textTargets:[{nodeId:'text',focusActionId:'v3-focus-text'}],textReport:{reportId:id+':texts',reportKind:'apollo-text-audit-report',summary:{scannedTextNodes:1},facts:{texts:[{node:{id:'text',visible:true},text:'Оплатить',ancestors:[]}]}}});
const result=id=>Object.assign(capture(id),{report:{scan:{selection:[{name:'Проверенная синтетическая область'}]}},visibleViews:{customStyles:[{id:'raw-color',name:'Union',reason:'fill',resource:{type:'raw-value',name:'Raw fill'},focusActionId:'v3-focus-color',actions:Array.from({length:27},(_,i)=>({id:'binding-'+i,kind:'bind-variable',label:'Привязать',targetName:'Token/'+i,targetLibrary:'Interface Dynamic'}))},{id:'local-color',name:'Local layer',reason:'fill',resource:{type:'style',name:'My local style'}}],deprecatedStyles:[{id:'old-style',name:'Deprecated layer',reason:'fill',styleLabel:'Old color',sourceLibrary:'Color library'}],relevance:{current:[{id:'root',name:'Button',componentKey:'component',focusActionId:'v3-focus-0',librarySource:'Web _ Core'}],unknown:[{id:'unknown',name:'Неизвестный компонент',comparisonIssues:['Эталон недоступен'],relevance:'unknown'}]},changes:[{id:'root',name:'Button',componentKey:'component',librarySource:'Web _ Core',focusActionId:'v3-focus-0',diffs:[{nodeId:'text',focusActionId:'v3-focus-text',message:'Изменена типографика',details:{property:'text.style',reference:{displayName:'Action/16–20 Component Primary'},actual:{displayName:'Action/11–16 Secondary Small'}},assessment:{verdict:'violation',message:'Используй типографику компонента.'},actions:[{id:'v3-action-0',label:'Сбросить'}]},{nodeId:'text',message:'Допустимый текст',assessment:{verdict:'allowed',message:'Текст можно менять.'}}]}]},baseChecks:[{id:'theme',classification:'compliant',message:'На текущей странице явно выбран режим Corp.'},{id:'font',classification:'compliant',message:'На текущей странице выбран AlfaSans.'}]});
async function checkCorporateBatch(page,batchRun,width){
 const names=['[D][Corporate] Button','[M][Corporate] AmountInput'];
 const choices=corporate('filter','[D][Corporate] FilterTag',0,'choose-component');
 choices.filterTagVariant={View:'Outlined'};
 choices.actions.push(Object.assign({},choices.actions[0],{id:'filter-muted',targetName:'[D] FilterTag · Muted'}));
 const unavailable=corporate('other','[D][Corporate] Another',0,null);
 const provideCorporate=async(id,rows)=>{
  const report=Object.assign(result(id),{visibleViews:{themization:rows}});
  await page.evaluate(({schema,result})=>window.__emit({type:'v3-audit-result',schemaVersion:schema,requestId:result.runId,kind:'components',result}),{schema:B,result:report});
 };
 await provideCorporate(batchRun,[choices,corporate('btn',names[0],0),unavailable,corporate('amount',names[1],0)]);
 await page.getByRole('button',{name:'База: 4 замечаний',exact:true}).click();
 const replaceAll=page.getByRole('button',{name:'Заменить всё',exact:true});
 const chooseReplacement=page.getByRole('button',{name:'Выбрать замену',exact:true});
 const heading=page.getByRole('heading',{name:'Компоненты с несколькими заменами',exact:true});
 await replaceAll.waitFor();
 assert.equal(await page.getByRole('button',{name:'Заменить',exact:true}).count(),2);
 assert.ok((await page.getByText('Есть прямая замена',{exact:true}).boundingBox()).x<(await replaceAll.boundingBox()).x);
 assert.equal(await heading.evaluate(node=>node.nextElementSibling.getBoundingClientRect().top-node.getBoundingClientRect().bottom),20);
 for(const name of names)assert.ok((await page.getByText(name,{exact:true}).boundingBox()).y<(await heading.boundingBox()).y);
 await page.evaluate(()=>{window.__restoreSwap='btn-0';});
 await replaceAll.focus();
 await page.keyboard.press('Enter');
 await page.waitForFunction(runId=>window.__wire.some(m=>m.runId===runId&&m.actionId==='btn-0'),batchRun);
 assert.equal(await replaceAll.isDisabled(),true);
 assert.equal(await chooseReplacement.isDisabled(),true);
 const firstRecheck=await page.evaluate(()=>window.__nextRecheck);
 await provideCorporate(firstRecheck,[choices,unavailable,corporate('btn',names[0],1),corporate('amount',names[1],1)]);
 await page.waitForFunction(runId=>window.__wire.some(m=>m.runId===runId&&m.actionId==='amount-1'),firstRecheck);
 const secondRecheck=await page.evaluate(()=>window.__nextRecheck);
 await provideCorporate(secondRecheck,[choices,unavailable,corporate('btn',names[0],2)]);
 await page.getByText('Заменено 1 из 2. Пропущено после отката — 1.',{exact:true}).waitFor();
 assert.equal(await replaceAll.isEnabled(),true);
 assert.equal(await page.getByText(names[0],{exact:true}).count(),1);
 assert.equal(await page.getByText(names[1],{exact:true}).count(),0);
 await page.screenshot({path:path.join(out,`corporate-recovery-${width}.png`),animations:'disabled'});
 assert.equal(await chooseReplacement.isEnabled(),true);
 assert.equal(await page.getByText('[D][Corporate] Another',{exact:true}).count(),1);
 await chooseReplacement.click();
 await page.getByRole('button',{name:'[D] FilterTag · Filled',exact:true}).waitFor();
 await page.getByRole('button',{name:'[D] FilterTag · Muted',exact:true}).waitFor();
 await page.keyboard.press('Escape');
 assert.equal(await page.evaluate(()=>window.__wire.filter(m=>m.actionId?.startsWith('filter-')).length),0);
}
async function checkTextCloseConfirmation(page,width){
  const runsBefore=await page.evaluate(()=>window.__wire.filter(m=>m.type==='v3-audit-run').length);
  await page.getByRole('button',{name:'Тулзы',exact:true}).click();
  await page.getByRole('button',{name:'Проверка текстов',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.__wire.filter(m=>m.type==='v3-audit-run').length),runsBefore,'opening the tool must not start a check');
  await page.getByRole('button',{name:'Запустить проверку',exact:true}).click();await page.waitForFunction(()=>window.__lastRun?.kind==='texts');
  const cancelledTextRun=await page.evaluate(()=>window.__lastRun.requestId);
  const closeTexts=page.getByRole('button',{name:'Закрыть проверку текстов',exact:true});
  const confirmation=page.getByRole('dialog',{name:'Завершить проверку?',exact:true});
  const cancelCount=()=>page.evaluate(id=>window.__wire.filter(m=>m.type==='v3-audit-cancel'&&m.requestId===id).length,cancelledTextRun);
  await closeTexts.click();await confirmation.waitFor();
  await page.getByText('Все данные будут потеряны, придётся запускать заново',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Остаться',exact:true}).evaluate(node=>node===document.activeElement),true);
  await page.screenshot({path:path.join(out,`texts-close-confirm-${width}.png`),animations:'disabled'});
  await page.getByRole('button',{name:'Остаться',exact:true}).click();await confirmation.waitFor({state:'detached'});
  assert.equal(await cancelCount(),0);assert.equal(await closeTexts.evaluate(node=>node===document.activeElement),true);
  await page.keyboard.press('Escape');await confirmation.waitFor();
  await page.keyboard.press('Escape');await confirmation.waitFor({state:'detached'});assert.equal(await cancelCount(),0);
  await closeTexts.click();await confirmation.waitFor();
  await page.getByRole('button',{name:'Закрыть: Завершить проверку?',exact:true}).click();await confirmation.waitFor({state:'detached'});assert.equal(await cancelCount(),0);
  await closeTexts.click();await confirmation.waitFor();await page.getByRole('button',{name:'Завершить',exact:true}).click();
  await closeTexts.waitFor({state:'detached'});await confirmation.waitFor({state:'detached'});
  await page.waitForFunction(id=>window.__wire.some(m=>m.type==='v3-audit-cancel'&&m.requestId===id),cancelledTextRun);
  assert.equal(await cancelCount(),1);
  await page.getByRole('button',{name:'Проверка текстов',exact:true}).click();
  await page.getByRole('button',{name:'Запустить проверку',exact:true}).click();
  await page.waitForFunction(old=>window.__lastRun.kind==='texts'&&window.__lastRun.requestId!==old,cancelledTextRun);
  const textRun=await page.evaluate(()=>window.__lastRun.requestId);
  await page.evaluate(({schema,id,result})=>window.__emit({type:'v3-audit-result',schemaVersion:schema,requestId:id,kind:'texts',result}),{schema:B,id:cancelledTextRun,result:capture(cancelledTextRun)});
  assert.equal(await page.getByText('Уточни текст',{exact:true}).count(),0,'late cancelled result must not replace the running check');
  await closeTexts.click();await confirmation.waitFor();
  await page.evaluate(({schema,id,result})=>window.__emit({type:'v3-audit-result',schemaVersion:schema,requestId:id,kind:'texts',result}),{schema:B,id:textRun,result:capture(textRun)});
  await page.getByText('Уточни текст',{exact:true}).waitFor();await confirmation.waitFor({state:'detached'});
  await page.getByRole('button',{name:'Показать в макете',exact:true}).click();
  await page.getByRole('button',{name:'Закрыть проверку текстов',exact:true}).click();
}
async function run(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});const checks=[];
 try{for(const width of (process.env.APOLLO_TEXT_CLOSE_CONFIRM_ONLY==='1'?[640,800]:[800])){
  const page=await browser.newPage({viewport:{width,height:860}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('http://localhost:3001/**',async route=>{
   const url=new URL(route.request().url());let data={};
   if(url.pathname==='/health')data={ok:true,proxy:{version:req.minProxyVersion},compatibility:{protocolVersion:req.protocolVersion,data:{state:'ready',version:'a'.repeat(64),schemaVersion:req.dataSchemaVersion,profileVersion:req.dataProfiles.at(-1),deliveryProfile:req.deliveryProfile,generatedAt:req.minDataGeneratedAt}}};
   else if(url.pathname==='/v1/audit-data/manifest')data={schemaVersion:'apollo.v3-audit-data.v1',dataId:'a'.repeat(64),files:[{id:'b'.repeat(64),roles:['structure-catalog'],channels:['Desktop'],source:{repo:'synthetic',path:'JSONS/components/Example.catalog.json'},sha256:'c'.repeat(64),bytes:100}]};
   else if(url.pathname==='/v2/contracts/data-overview')data={schemaVersion:'apollo.contract-data.v1',rows:[],sources:Object.fromEntries(['checking','figma','frontend'].map(key=>[key,{status:'connected',reason:'Synthetic'}]))};
   else if(url.pathname==='/v1/analyze/codex/runs')data={success:true,run:{id:'synthetic-model',status:'completed',validation:{findings:[{id:'text-1',nodeId:'text',priority:'warning',title:'Уточни текст',observed:'Добавь предмет действия.',evidence:[]}],responseMarkdown:'Синтетическая проверка текстов завершена.'}}};
   else if(url.pathname==='/usage/local')data={success:true,id:route.request().postDataJSON().id,status:route.request().postDataJSON().status};
   else {await route.fulfill({status:503,contentType:'application/json',body:'{"error":"OWNED_FIXTURE_UNAVAILABLE"}'});return;}
   await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  });
  await page.setContent('<html><head></head><body></body></html>');
  const install=({schema})=>{
   window.__wire=[];window.__emit=message=>window.postMessage({pluginMessage:message},'*');
   window.addEventListener('message',event=>{const m=event.data?.pluginMessage;if(!m)return;window.__wire.push(m);
    const emit=window.__emit;
    if(m.type==='ready')setTimeout(()=>emit({type:'selection',pageId:'page',id:'root',name:'Синтетическая область',valid:true}),0);
    if(m.type==='design-check-ui-request')setTimeout(()=>emit({type:'design-check-ui-result',schemaVersion:m.schemaVersion,requestId:m.requestId,operation:m.operation,result:null}),0);
    if(m.type==='contract-data-request')setTimeout(()=>emit({type:'contract-data-result',requestId:m.requestId,result:{mode:'proxy',contracts:[]}}),0);
    if(m.type==='v3-audit-run'){window.__lastRun=m;setTimeout(()=>emit({type:'v3-audit-progress',schemaVersion:schema,requestId:m.requestId,progress:{stage:'tokens',message:'Подготавливаем токены…'}}),0);}
    if(m.type==='v3-audit-focus'||m.type==='v3-audit-verify')setTimeout(()=>emit({type:'v3-audit-operation-result',schemaVersion:schema,requestId:m.requestId,runId:m.runId,message:''}),0);
    if(m.type==='v3-audit-cancel')setTimeout(()=>emit({type:'v3-audit-cancelled',schemaVersion:schema,requestId:m.requestId,code:'AUDIT_CANCELLED'}),0);
    if(m.type==='v3-audit-action'){
     window.__nextRecheck='synthetic-recheck-'+m.requestId;
     const restored=m.actionId===window.__restoreSwap;
     setTimeout(()=>emit({type:restored?'v3-audit-operation-error':'v3-audit-operation-result',schemaVersion:schema,requestId:m.requestId,runId:m.runId,mutationStarted:true,recheckRequestId:window.__nextRecheck,code:restored?'AUDIT_COMPONENT_SWAP_RESTORED':undefined,message:restored?'':'Изменения сброшены.'}),0);
    }
    if(m.type==='token-journal-request')setTimeout(()=>emit({type:'token-journal-result',schemaVersion:m.schemaVersion,requestId:m.requestId,operation:m.operation,result:m.operation==='pending'?{records:[],unreadable:0,invalidIds:[]}:{id:m.payload?.record?.id}}),0);
    if(m.type==='audit-statistics-request')setTimeout(()=>emit({type:'audit-statistics-result',requestId:m.requestId,operation:m.operation,result:m.operation==='pending'?{reports:[],payloadHashes:[],unreadable:0}:{reportId:m.report?.reportId}}),0);
   });
  };
  const bootstrap='<script>('+install.toString()+')('+JSON.stringify({schema:B})+');</script>';
  const built=process.env.APOLLO_V3_UI_DIST_HTML;
  const html=built?fs.readFileSync(built,'utf8').replace('</head>',()=>bootstrap+'</head>')
   :fs.readFileSync(path.join(A,'src/ui.html'),'utf8').replace('<script>__APOLLO_UI__',()=>bootstrap+'<script>__APOLLO_UI__').replace('__APOLLO_UI_CSS__',fs.readFileSync(path.join(out,'ui.css'),'utf8')).replace('__APOLLO_UI__',()=>fs.readFileSync(path.join(out,'ui.js'),'utf8').replace(/<\/script/gi,'<\\/script'));
  await page.setContent(html);await page.getByRole('button',{name:'Проверить',exact:true}).waitFor();
  if(process.env.APOLLO_TEXT_CLOSE_CONFIRM_ONLY==='1'){
   await checkTextCloseConfirmation(page,width);
   assert.deepEqual(errors,[]);
   checks.push({width,noAutorun:true,stayKeepsRun:true,confirmationEscapeKeepsRun:true,confirmedCancellation:true,lateCancelledResultIgnored:true,completedRunDismissesConfirmation:true,idleClose:true,keyboardFocus:true});
   await page.close();continue;
  }
  await page.getByRole('button',{name:'Проверить',exact:true}).click();
  await page.getByText('Подготавливаем токены…',{exact:true}).waitFor();assert.equal(await page.locator('.apollo-overview-total [role="img"]').count()>0,true,'shared mascot accompanies progress');
  await page.screenshot({path:path.join(out,`progress-${width}.png`)});
  const initial=await page.evaluate(()=>window.__lastRun.requestId);
  if(process.env.APOLLO_V3_UI_CASE==='corporate-batch'){
   await checkCorporateBatch(page,initial,width);
   assert.deepEqual(errors,[]);
   checks.push({width,corporateBatch:true,continuedAfterRollback:true,headingGap:20,keyboard:true});
   await page.close();continue;
  }
  await page.evaluate(({schema,id,result})=>window.__emit({type:'v3-audit-result',schemaVersion:schema,requestId:id,kind:'components',result}),{schema:B,id:initial,result:result(initial)});
  await page.getByRole('button',{name:/Компоненты: 1 замечаний/}).click();await page.getByText('Используй типографику компонента.',{exact:true}).first().waitFor();
  assert.equal(await page.getByRole('button',{name:'Не удалось проверить · 1',exact:true}).count(),0);assert.equal(await page.locator('.apollo-audit-footer').isVisible(),false);for(const title of ['Пресеты','Технические','Все отличия от эталона','В каталоге'])assert.equal(await page.getByRole('button',{name:title,exact:true}).count(),0);
  await page.getByRole('button',{name:'Показать в макете',exact:true}).click();await page.waitForFunction(()=>window.__wire.some(m=>m.type==='v3-audit-focus'));
  await page.getByRole('button',{name:'Сбросить',exact:true}).click();await page.getByText('Перепроверяем область…',{exact:true}).first().waitFor();
  await page.evaluate(({schema,result})=>{const id=window.__nextRecheck;result.runId=id;window.__emit({type:'v3-audit-result',schemaVersion:schema,requestId:id,kind:'components',result});},{schema:B,result:result('synthetic-recheck')});
  await page.getByRole('button',{name:'Сбросить',exact:true}).waitFor();
  await page.getByRole('button',{name:'Сведения проверки',exact:true}).click();await page.getByRole('dialog').waitFor();await page.screenshot({path:path.join(out,`finding-${width}.png`)});await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Вернуться к обзору проверки',exact:true}).click();await page.getByRole('button',{name:/Стили и токены: 3 замечаний/}).click();await page.getByRole('button',{name:'Детач · 1',exact:true}).click();
  const picker=page.getByRole('combobox',{name:'Привязать стиль или токен'});assert.equal(await picker.count(),1);assert.equal(await picker.locator('option').count(),28);assert.match(await picker.textContent(),/Token\/26 · Interface Dynamic/);assert.equal(await page.getByRole('button',{name:'Привязать',exact:true}).count(),0);
  const panelBefore=await page.locator('.apollo-results').boundingBox();await picker.selectOption('binding-26');await page.waitForFunction(()=>window.__wire.some(m=>m.type==='v3-audit-action'&&m.actionId==='binding-26'));await page.evaluate(({schema,result})=>{const id=window.__nextRecheck;result.runId=id;window.__emit({type:'v3-audit-result',schemaVersion:schema,requestId:id,kind:'components',result});},{schema:B,result:result('synthetic-recheck')});await picker.waitFor();const panelAfter=await page.locator('.apollo-results').boundingBox();assert.equal(panelBefore.height,panelAfter.height,'binding choices do not stretch results pane');assert.equal(await page.locator('.apollo-audit-footer').isVisible(),false);await page.screenshot({path:path.join(out,`bindings-${width}.png`)});

  await page.evaluate(schema=>window.__emit({type:'v3-audit-invalidated',schemaVersion:schema,runId:window.__nextRecheck}),B);await page.getByText('Показаны результаты проверки Проверенная синтетическая область',{exact:true}).first().waitFor();assert.equal(await picker.isDisabled(),true);
  await page.getByRole('button',{name:'Проверка',exact:true}).click();const previousRun=await page.evaluate(()=>window.__lastRun?.requestId);await page.getByRole('button',{name:'Проверить',exact:true}).click();await page.waitForFunction(previous=>window.__lastRun?.kind==='components'&&window.__lastRun.requestId!==previous,previousRun);const warningRun=await page.evaluate(()=>window.__lastRun.requestId);const warning=Object.assign(result(warningRun),{visibleViews:{relevance:{update:[{id:'old-component',name:'Old component',focusActionId:'v3-focus-old'}]}}});await page.evaluate(({schema,id,result})=>window.__emit({type:'v3-audit-result',schemaVersion:schema,requestId:id,kind:'components',result}),{schema:B,id:warningRun,result:warning});await page.locator('.apollo-overview .quality-warning').waitFor();
  const emptyStyles=page.getByRole('button',{name:'Стили и токены: 0 замечаний',exact:true});assert.equal(await emptyStyles.isDisabled(),true);assert.equal(await emptyStyles.locator('strong').evaluate(node=>getComputedStyle(node).color),'rgba(4, 4, 19, 0.55)');assert.equal(await page.getByRole('button',{name:'База: 0 замечаний',exact:true}).isDisabled(),true);await page.screenshot({path:path.join(out,`overview-warning-${width}.png`)});
  await page.getByRole('button',{name:/Компоненты: 1 замечаний/}).click();await page.getByText('Компонент требует обновления.',{exact:true}).waitFor();assert.equal(await page.getByRole('img',{name:'Замечание',exact:true}).count(),1);await page.screenshot({path:path.join(out,`component-warning-${width}.png`)});
  await checkTextCloseConfirmation(page,width);
  await page.getByRole('button',{name:'Открыть настройки Apollo',exact:true}).click();await page.getByRole('button',{name:'Посмотреть данные',exact:true}).click();await page.getByRole('heading',{name:'Проверка V3',exact:true}).waitFor();assert.equal(await page.getByRole('columnheader',{name:'Проверка',exact:true}).count(),0);await page.screenshot({path:path.join(out,`data-${width}.png`)});await page.keyboard.press('Escape');
  const overflow=await page.evaluate(()=>({viewport:innerWidth,root:document.documentElement.scrollWidth,elements:Array.from(document.querySelectorAll('body *')).filter(node=>node.getClientRects().length&&node.getBoundingClientRect().right>innerWidth+1).map(node=>({tag:node.tagName,classes:node.className,right:node.getBoundingClientRect().right,overflow:getComputedStyle(node).overflow})).slice(0,30)}));assert.deepEqual(errors,[]);assert.equal(overflow.root,overflow.viewport,'no viewport overflow');
  const wire=await page.evaluate(()=>window.__wire);assert(!wire.some(m=>['audit','load-contract','resolve-contracts','document-audit-request'].includes(m.type)));
  checks.push({width,overflow,progress:true,results:true,hiddenUnknown:true,dropdown:true,resultFooterHidden:true,warningOnlyMascot:true,disabledEmptyGroups:true,focus:true,resetRecheck:true,stale:true,texts:true,modal:true,keyboard:true,textCloseConfirmation:true,stayKeepsRun:true,confirmationEscapeKeepsRun:true,confirmedCancellation:true,lateCancelledResultIgnored:true,completedRunDismissesConfirmation:true});await page.close();
 }
 fs.writeFileSync(path.join(out,'BROWSER-CONFIRM.json'),JSON.stringify({status:'PASS',checks},null,2));
 }finally{await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
