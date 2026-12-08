const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {WIRE,WIRE_V2,WIRE_V4,GATE_LABELS} = require('../src/skills/text-reviewer/protocol');
const requirements = require('../src/compatibility-requirements.json');

const routeName = '/skills/text-reviewer';
const id = 'run_a33681d8-e5b6-41c1-a499-e40a54186d57';
const date = '2026-11-30T12:00:00Z';
const findingId = '0'.repeat(24);
const reason={kind:'ux_writer_unknown',message:'Нужен актуальный прогон проверки текстов.'};
const pending={status:'pending'}, reviewRevision='a'.repeat(64);
const readiness={status:'text_only',basis:'partial'};
const recommendation={status:'classic',reasons:[reason]};
const criticalReason={kind:'critical_texts_unverified',message:'Не удалось подтвердить текст об условиях платежа.'};
const gates=Object.fromEntries(Object.keys(GATE_LABELS).map(key=>[key,{status:'unknown',reasons:[reason]}]));
gates.criticalTexts={status:'unknown',reasons:[criticalReason]};
const result = {schemaVersion:WIRE_V2,name:'Оплата счёта',run:1,date,version:'0.2.1',model:'fixture',
  releaseId:'b'.repeat(64),inputHash:'e'.repeat(64),hub:null,comparison:null,gaps:[],
  screens:[{id:'1:1',name:'Подтверждение платежа'}],counts:{red:1,yellow:0,nonText:1},
  toFastTrack:[{screenId:'1:1',issue:'Добавить способ повторить платёж'}],
  coverage:[{screenId:'1:1',requirementId:'fee',status:'covered',text:'Показать комиссию',evidence:'Комиссия 3 ₽'}],
  findings:[{id:findingId,screenId:'1:1',ruleId:'flow.recovery',signal:'red',how:'design',
    issue:'Добавить способ повторить платёж',evidence:'С экрана ошибки можно только уйти',variant:null,repeat:false}],
  readiness,recommendation,gates,editorDecision:pending,reviewRevision,
  history:{version:2,run:1,open:[],runs:[{kind:'reviewed',run:1,date,version:'0.2.1',model:'fixture',
    readiness,recommendation,editorDecision:pending,reviewRevision}],stats:{given:1,ownWay:0,asRecommended:0,dropped:0}}};
const stopped={schemaVersion:WIRE_V2,name:'Оплата счёта',readiness:{status:'unknown',basis:'none'},
  recommendation:{status:'stopped',reasons:[{kind:'passport_field_required_copy',message:'Нужно заполнить или уточнить: Что тексты обязаны донести'}]},gates,
  editorDecision:pending,findings:[],history:null,hub:null};
const candidate=structuredClone(result);
candidate.readiness=candidate.history.runs[0].readiness={status:'text_only',basis:'complete'};
candidate.recommendation=candidate.history.runs[0].recommendation={status:'fast_track_candidate',reasons:[]};
candidate.gates=Object.fromEntries(Object.keys(GATE_LABELS).map(key=>[key,{status:'passed',reasons:[]}]));
candidate.findings=[];candidate.toFastTrack=[];candidate.counts={red:0,yellow:0,nonText:0};

function nativeMock() {
  window.fixturePassport = 'incomplete';
  window.fixtureCaptures = 0;
  window.fixtureClarificationWrites = 0;
  window.fixturePassportFields = {};
  window.addEventListener('message',({data}) => {
    const request=data?.pluginMessage;
    const emit=message=>setTimeout(()=>window.postMessage({pluginMessage:message},'*'),0);
    if(request?.type==='ready') emit({type:'selection',id:'fixture',pageId:'page',name:'Оплата счёта',valid:true});
    if(request?.type!=='text-reviewer-request') return;
    const {requestId,operation}=request;
    const visual=window.fixtureVisual;
    if(visual) {
      const {statusEntry,request:input,expectedResult}=visual;
      const {capture:flow,images:screenshots,sectionImage}=input;
      const reply=result=>emit({type:'text-reviewer-reply',requestId,result});
      if(operation==='inspect') return reply({status:'ready',name:flow.section.name,screens:flow.screens.length,
        scopeId:requestId,reviewerCurrentRevision:statusEntry.originalRevision});
      if(operation==='capture') return reply({status:'ready',captureId:requestId,data:{flow,screenshots,sectionImage,
        scope:{screenIds:flow.screens.map(screen=>screen.id)}}});
      if(operation==='accept-original') {
        window.fixtureIdenticalRenderInput=JSON.stringify(request.payload.renderInput)===JSON.stringify(expectedResult.renderInput);
        return reply({view:{review:expectedResult.review,order:expectedResult.review.screens,transitions:[]},csv:expectedResult.csv});
      }
      if(operation==='save') {window.fixtureSavedWire=request.schemaVersion;return reply({frameId:'12:1'});}
      return;
    }
    let result;
    const context=()=>({status:window.fixturePassport,name:'Оплата счёта',screens:1,missing:['Цель бизнеса'],
      passportRevision:(window.fixtureClarificationWrites ? 'e' : 'c').repeat(64)});
    if(operation==='inspect') {window.fixtureScope=requestId;result=Object.assign(context(),{scopeId:requestId});}
    if(operation==='clarify-passport') {
      if (request.payload.revision!==context().passportRevision || request.payload.scopeId!==window.fixtureScope) {
        emit({type:'text-reviewer-reply',requestId,error:'TEXT_REVIEWER_STALE'});
        return;
      }
      window.fixtureClarificationWrites++;
      window.fixturePassportFields=request.payload.fields;
      result={saved:true,context:context()};
    }
    if(operation==='capture') {
      if(request.payload.scopeId!==window.fixtureScope){
        emit({type:'text-reviewer-reply',requestId,error:'TEXT_REVIEWER_STALE'});
        return;
      }
      window.fixtureCaptures++;
      result={status:'ready',captureId:requestId,passportRevision:context().passportRevision,data:{history:null,passportEvidence:null,
        passport:Object.entries(window.fixturePassportFields).map(([field,text])=>({id:field,field,text,hypothesis:false})),
        scope:{fileKey:'fixture',pageId:'page',screenIds:['1:1'],scopeRevision:'d'.repeat(64)},
        screens:[{id:'1:1',name:'Подтверждение платежа',image:'fixture'}]}};
    }
    if(operation==='save') { window.fixtureSaved=request.payload.result.run; result={frameId:'12:1'}; }
    if(operation==='focus') { window.fixtureFocused=request.payload.screenId; result={focused:true}; }
    if(result) emit({type:'text-reviewer-reply',requestId,result});
  });
}

async function run() {
  const bundle=process.env.APOLLO_V3_UI_BUNDLE_ROOT || path.join(__dirname,'../dist');
  const visual=process.env.APOLLO_REVIEWER_VISUAL_WIRE_FIXTURE && require(process.env.APOLLO_REVIEWER_VISUAL_WIRE_FIXTURE);
  const html=(await fs.readFile(path.join(bundle,'ui.html'),'utf8')).replace('</head>','<script>('+nativeMock.toString()+')();</script></head>');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try {
    const page=await browser.newPage({viewport:{width:800,height:860}});
    page.setDefaultTimeout(8000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    let launches=0, complete=false, supportsV2=false, supportsVisual=false;
    await page.route('**/*',route=>route.abort());
    await page.route('http://localhost:3001/**',async route=>{
      const req=route.request(), name=new URL(req.url()).pathname;
      const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST'};
      if(req.method()==='OPTIONS') return route.fulfill({status:204,headers});
      const send=(json,status=200)=>route.fulfill({json,status,headers});
      if(name==='/health') return send({ok:true,proxy:{version:requirements.minProxyVersion},compatibility:{
        protocolVersion:requirements.protocolVersion,data:{state:'ready',version:'a'.repeat(64),schemaVersion:requirements.dataSchemaVersion,
          profileVersion:requirements.dataProfiles.at(-1),deliveryProfile:requirements.deliveryProfile,generatedAt:date}}});
      if(supportsVisual && name===routeName+'/status') return send({schemaVersion:WIRE,available:true,
        schemaVersions:[WIRE_V2,WIRE_V4],originals:[visual.statusEntry]});
      if(supportsVisual && name===routeName+'/runs') {
        assert.deepEqual(req.postDataJSON(),{...visual.request,uxWriterStatus:'unknown'});
        return send(visual.completedRun);
      }
      if(name===routeName+'/status') return send({schemaVersion:WIRE,available:true,releaseId:'b'.repeat(64),
        ...(supportsV2?{schemaVersions:[WIRE,WIRE_V2]}:{})});
      if(name===routeName+'/runs') {
        launches++;
        assert.match(req.headers()['x-apollo-text-reviewer-key'],/^[a-f0-9]{64}$/);
        assert.equal(req.postDataJSON().screens[0].image,'fixture');
        assert.equal(req.postDataJSON().schemaVersion,WIRE_V2);
        assert.equal(req.postDataJSON().passportEvidence,null);
        assert.equal(req.postDataJSON().uxWriterEvidence,null);
        assert.deepEqual(req.postDataJSON().passport,launches>=2 ?
          [{id:'required_copy',field:'required_copy',text:'Показать, когда зачислится платёж',hypothesis:false}] : []);
        if(launches===1) return send({schemaVersion:WIRE_V2,id,status:'completed',result:stopped});
        if(launches===3) return send({schemaVersion:WIRE_V2,id,status:'completed',result:candidate});
        return send({schemaVersion:WIRE_V2,id,status:'awaiting_approval'},202);
      }
      if(name===routeName+'/runs/'+id) return send(complete?{schemaVersion:WIRE_V2,id,status:'completed',result}:{schemaVersion:WIRE_V2,id,status:'awaiting_approval'});
      return send({error:'SYNTHETIC_ROUTE_UNAVAILABLE'},503);
    });
    await page.setContent(html);
    await page.getByRole('navigation',{name:'Разделы Apollo'}).getByRole('button',{name:'Тулзы',exact:true}).click();
    const card=page.getByRole('button',{name:'Редакторское ревью',exact:true});
    await card.click();
    const dialog=page.getByRole('dialog',{name:'Редакторское ревью',exact:true});
    await dialog.locator('.apollo-shared-stage').getByText('Оплата счёта',{exact:true}).waitFor();
    assert.equal(await dialog.getByRole('textbox',{name:'Цель бизнеса'}).count(),0);
    assert.ok(await dialog.getByRole('button',{name:'Начать ревью'}).isEnabled());
    assert.equal(await page.evaluate(()=>window.fixtureCaptures),0);
    assert.equal(launches,0);
    await page.evaluate(()=>{window.fixturePassport='ready';});
    await page.evaluate(()=>window.postMessage({pluginMessage:{type:'selection',id:'fixture-ready',pageId:'page',name:'Оплата счёта',valid:true}},'*'));
    await dialog.getByRole('button',{name:'Начать ревью'}).click();
    await dialog.getByRole('alert').filter({hasText:'поддержкой редакторского ревью v2'}).waitFor();
    assert.equal(await page.evaluate(()=>window.fixtureCaptures),0);
    supportsV2=true;
    await dialog.getByRole('button',{name:'Начать ревью'}).click();
    await dialog.getByRole('heading',{name:'Дополните паспорт задачи'}).waitFor();
    const field=dialog.getByRole('textbox',{name:'Что тексты обязаны донести'});
    const next=dialog.getByRole('button',{name:'Сохранить и продолжить'});
    assert.ok(await field.evaluate(node=>document.activeElement===node));
    assert.ok(await next.isDisabled());
    await field.fill('   ');
    assert.ok(await next.isDisabled());
    assert.equal(launches,1);
    await field.fill('Показать, когда зачислится платёж');
    assert.ok(await next.isEnabled());
    const pinned=await page.evaluate(()=>window.fixtureScope);
    const selectNone=()=>page.evaluate(()=>window.postMessage({pluginMessage:{type:'selection',id:'',pageId:'page',name:'',valid:false}},'*'));
    await selectNone();
    assert.equal(await field.inputValue(),'Показать, когда зачислится платёж');
    assert.equal(await page.evaluate(()=>window.fixtureScope),pinned);
    assert.equal(await dialog.getByRole('button',{name:'Сохранить в Figma'}).count(),0);
    assert.equal(await dialog.getByRole('button',{name:'Скачать CSV'}).count(),0);
    const content=dialog.locator('main');
    assert.ok(await content.evaluate(node=>node.scrollWidth<=node.clientWidth));
    await next.click();
    await dialog.getByText('Подтвердите отправку данных в Apollo Proxy.').waitFor();
    assert.equal(launches,2);
    assert.equal(await page.evaluate(()=>window.fixtureClarificationWrites),1);
    assert.equal(await page.evaluate(()=>window.fixtureSaved),undefined);
    await page.evaluate(()=>window.postMessage({pluginMessage:{type:'selection',id:'irrelevant',pageId:'page',name:'Чужой фрейм',valid:true}},'*'));
    const [runningFile]=await Promise.all([page.waitForEvent('download'),dialog.getByRole('button',{name:'Скачать диагностику',exact:true}).click()]);
    const running=JSON.parse(await fs.readFile(await runningFile.path(),'utf8'));
    assert.equal(running.lastAttempt.status,'running');
    assert(!JSON.stringify(running).includes('Показать, когда зачислится платёж'));
    complete=true;
    await dialog.getByText('Классическое ревью',{exact:true}).waitFor();
    await dialog.getByText('Уточнения сохранены в паспорте задачи.',{exact:true}).waitFor();
    await dialog.getByText('В проверенной части достаточно правок текстом',{exact:true}).waitFor();
    await dialog.getByText('Основания рекомендации',{exact:true}).click();
    const criticalGate=dialog.locator('dl > div').filter({has:page.getByText(GATE_LABELS.criticalTexts,{exact:true})});
    await criticalGate.getByText('Требует проверки',{exact:false}).waitFor();
    await criticalGate.getByText(criticalReason.message,{exact:true}).waitFor();
    assert.equal(await criticalGate.getByText(reason.message,{exact:true}).count(),0);
    await dialog.getByRole('button',{name:'Показать экран'}).click();
    await page.waitForFunction(()=>window.fixtureFocused==='1:1');
    await dialog.getByRole('button',{name:'Скачать',exact:true}).click();
    const menu=dialog.getByRole('group',{name:'Файлы редакторского ревью'});
    assert.ok(await menu.getByRole('button',{name:'Скачать CSV'}).isEnabled());
    assert.ok(await menu.getByRole('button',{name:'Скачать диагностику'}).isEnabled());
    await page.keyboard.press('Escape');
    await dialog.getByRole('button',{name:'Сохранить в Figma'}).click();
    await dialog.getByText('Ревью сохранено рядом с флоу.').waitFor();
    assert.equal(await page.evaluate(()=>window.fixtureSaved),1);
    await dialog.getByRole('button',{name:'Повторить ревью'}).click();
    await dialog.getByText('Кандидат на fast-track',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.fixtureClarificationWrites),1);
    const decision=dialog.getByText('Ждёт решения редактора',{exact:true});
    await decision.waitFor();
    assert.match(await decision.locator('..').innerText(),/^Решение редактора · Ждёт решения редактора$/u);
    assert.equal(await dialog.getByRole('button',{name:/Подтвердить.*fast-track/}).count(),0);
    const evidence=process.env.APOLLO_REVIEW_EVIDENCE;
    if(evidence) await page.screenshot({path:evidence,animations:'disabled'});
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.equal(await card.evaluate(n=>document.activeElement===n),true);
    if(visual) {
      supportsVisual=true;
      await page.reload();
      await page.setContent(html);
      await page.evaluate(fixture=>{window.fixtureVisual=fixture;},visual);
      await page.getByRole('navigation',{name:'Разделы Apollo'}).getByRole('button',{name:'Тулзы',exact:true}).click();
      await card.click();
      await dialog.getByRole('button',{name:'Начать ревью'}).click();
      const {review}=visual.expectedResult;
      const decision=dialog.getByRole('heading',{name:'Что делать с замечаниями'}).locator('..');
      await decision.getByText(review.practicalDecision.label,{exact:true}).waitFor();
      await decision.getByText(review.practicalDecision.reason,{exact:true}).waitFor();
      await dialog.getByText(`Проверено ${review.coverage.reviewed} из ${review.coverage.total} экранов`,{exact:false}).waitFor();
      assert.equal(await page.evaluate(()=>window.fixtureIdenticalRenderInput),true);
      await dialog.getByRole('button',{name:'Сохранить в Figma'}).click();
      await dialog.getByText('Ревью сохранено рядом с флоу.').waitFor();
      assert.equal(await page.evaluate(()=>window.fixtureSavedWire),WIRE_V4);
      assert.ok(await content.evaluate(node=>node.scrollWidth<=node.clientWidth));
      console.log('Text Reviewer v4 at 800 × 860: actual Proxy wire, coverage, editorial decision and save passed.');
    }
    assert.deepEqual(errors,[]);
    console.log('Text Reviewer v2 at 800 × 860: version refusal, clarification and resume, classic, candidate/pending, focus and save passed.');
  } finally { await browser.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
