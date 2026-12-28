const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const requirements = require('../src/compatibility-requirements.json');
const { PLACEHOLDER, WIRE, WIRE_V2:wire, WIRE_V4:modernWire } = require('../src/skills/task-passport/protocol');
const {PASSPORT_V07_REVISION,passportV07Scripts}=require('../src/skills/shared/editorial-profile');
const id = 'run_a33681d8-e5b6-41c1-a499-e40a54186d57';
const goal = 'Снизить число отказов при оплате счетов когда клиент впервые видит комиссию перед подтверждением операции онлайн';
const brief = 'Цель бизнеса: '+goal;
const runPath = '/skills/task-passport/runs';
const item = (value,source='none',screen=null,quote=null) => ({value,source,screen,quote});
const section = (title,rows) => ({title,rows:rows.map(([label,...items]) => ({label,items}))});
const draft = {status:'draft',editorialContext:{readiness:'insufficient',
  fields:{task_type:'missing',origin:'vague',goal:'grounded',action:'missing',required_copy:'grounded'},
  links:[
    {from:'s1',to:'s2',signal:'prototype',confirmation:'observed',confidence:'high'},
    {from:'s2',to:'s1',signal:'geometry',confirmation:'unconfirmed',confidence:'low'},
  ]},sections:[
  section('Паспорт', [
    ['Флоу',item('Оплата счёта','layout')], ['Платформа',item('Альфа-Бизнес','hypothesis')],
    ['Статус',item('Черновик: дизайнер дополняет и подтверждает')],
  ]),
  section('Контекст', [
    ['Тип задачи',item('Нужно заполнить','missing')], ['Откуда приходит пользователь',item('Нужно заполнить','missing')],
    ['Другие решения',item('Не указано')],
  ]),
  section('Задача', [
    ['Цель бизнеса',item(goal,'brief',null,goal)],
    ['Джоба пользователя',item('Пользователь хочет оплатить счёт и узнать комиссию до подтверждения платежа.','hypothesis')],
    ['Как работает фича',item('Нужно заполнить','missing')],
  ]),
  section('Флоу', [
    ['Точка входа',item('Переход к оплате счёта','layout','Подтверждение','Комиссия 3 ₽')],
    ['Целевое действие',item('Подтвердить платёж','layout','Подтверждение')],
    ['Сценарий по экранам',item('Пользователь открывает счёт и подтверждает платёж.','hypothesis')],
    ['Корнер-кейсы',item('Нужно заполнить','missing')],
  ]),
  section('Для редактора', [['Что тексты обязаны донести',item('Комиссия 3 ₽','layout','Подтверждение','Комиссия 3 ₽')]]),
  section('Для оценки задачи', [['Факты для оценки',item('Экранов в выделении: 2.')]]),
  section('Вопросы дизайнеру',[['Что уточнить',...[
    'Когда отображается комиссия?',
    'Какие ограничения действуют для платежа?',
    'Какой счёт выбран по умолчанию?',
    'Можно ли сменить получателя?',
    'Что видит пользователь без доступа к счёту?',
    'Как повторить платёж после ошибки?',
    'Когда появится квитанция?',
    'Показываем ли срок зачисления?',
    'В каком разделе искать платёж?',
    'Что не входит в эту итерацию?',
  ].map(question => item(question))]]),
]};

const v05Story = 'Пользователь проверяет комиссию и оплачивает счёт. По подтверждённому переходу открывается статус "Готово".\nВыписку можно скачать отдельно.';
const v05Unknown = 'Неизвестно, куда ведёт «Продолжить»: экран назначения не попал в выделение.';
const v05Question = 'Какой экран открывает «Продолжить»?';
const v05Draft = {
  ...draft,
  editorialContext:{...draft.editorialContext,links:[
    ...draft.editorialContext.links,
    {from:'s2',to:'s1',signal:'connector',confirmation:'unconfirmed',confidence:'medium'},
  ]},
  sections:draft.sections.map(entry => entry.title === 'Флоу' ? section('Флоу',[
    ['Целевое действие',item('Оплатить счёт','hypothesis'),item('Скачать выписку','hypothesis')],
    ['Сценарий по экранам',item(v05Story,'hypothesis'),item(v05Unknown,'missing')],
  ]) : entry.title === 'Вопросы дизайнеру' ? section(entry.title,[['Что уточнить',item(v05Question),item('=1+1')]]) : entry),
};

const v05TaskType = 'Доработка оплаты счёта';
const v05Action = 'Оплатить счёт';
const v05Origin = 'Из уведомления пользователь открывает счёт и нажимает «'+v05Action+'».';
const v05UnknownOnlyDraft = {
  ...v05Draft,
  editorialContext:{readiness:'insufficient',links:[],
    fields:{task_type:'grounded',origin:'grounded',goal:'grounded',action:'grounded',required_copy:'grounded'}},
  sections:v05Draft.sections.map(entry => {
    if (entry.title === 'Контекст') return section(entry.title,[
      ['Тип задачи',item(v05TaskType,'brief',null,v05TaskType)],
      ['Откуда приходит пользователь',item(v05Origin,'brief',null,v05Origin)],
    ]);
    if (entry.title !== 'Флоу') return entry;
    return {...entry,rows:entry.rows.map(row => row.label === 'Целевое действие'
      ? {...row,items:[item(v05Action,'brief',null,v05Action)]} : row)};
  }),
};

function nativeMock() {
  window.testNamingCaptures = 0;
  window.testPassportCaptures = 0;
  window.addEventListener('message', ({data}) => {
    const request = data?.pluginMessage;
    const emit = message => setTimeout(() => {
      window.postMessage({pluginMessage:message},'*');
    },0);
    if (request?.type === 'ready') emit({type:'selection',id:'sel1',pageId:'page',name:'Оплата счёта',valid:true});
    if (request?.type === 'layer-names-request' && request.operation === 'capture') {
      window.testNamingCaptures++;
      window.releaseNamingCapture = () => emit({type:'layer-names-result',schemaVersion:request.schemaVersion,
        requestId:request.requestId,operation:'capture',error:'Synthetic cancelled read'});
      return;
    }
    if (request?.type !== 'task-passport-request') return;
    const {requestId,operation,payload} = request;
    if (operation === 'capabilities') return emit({type:'task-passport-reply',requestId,
      result:{passportV07Revision:'6fbc72aaa2c5d774c0656d3308db91a0d50918cf'}});
    if (operation === 'capture' && request.schemaVersion === 'apollo.task-passport.v4') {
      window.testPassportV07Capture=payload;
      const screens=[{id:'12:2',name:'Экран оплаты'}];
      return emit({type:'task-passport-reply',requestId,result:{captureId:'synthetic-v07',snapshot:{name:'Оплата счёта',screens},
        flow:{flowIds:['12:2'],screens,edges:[],screensWithoutOutgoing:[]},screenshots:[]}});
    }
    if (operation === 'save') window.testPassportSaved = payload;
    else if (operation === 'focus') window.testPassportFocused=payload;
    else window.testPassportCaptures++;
    emit({type:'task-passport-reply',requestId,result:operation === 'save' ? {frameId:'12:1'} : operation === 'focus' ? {focused:true} : {
      captureId:'synthetic-capture',snapshot:{name:'Оплата счёта',screens:[
        {id:'s1',name:'Подтверждение',box:[0,0,400,800],texts:['Комиссия 3 ₽'],buttons:[],components:[]},
        {id:'s2',name:'Готово',box:[500,0,400,800],texts:[],buttons:[],components:[]},
      ],notes:[],links:[{from:'s1',to:'s2',signal:'prototype'}]},
    }});
  });
}

async function run() {
  const bundle = process.env.APOLLO_V3_UI_BUNDLE_ROOT || path.join(__dirname,'../dist');
  const built = await fs.readFile(path.join(bundle,'ui.html'),'utf8');
  const html = built.replace('</head>','<script>('+nativeMock.toString()+')();</script></head>');
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try {
    const page = await browser.newPage({viewport:{width:800,height:860}});
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror',error => errors.push(error.message));
    let capabilities = 0, launches = 0, key, issueDraft = false, oldProxy = true, modern = false, modernLaunches=0;
    let statusGate;
    await page.route('**/*', route => route.abort());
    await page.route('http://localhost:3001/**', async route => {
      const request = route.request(), pathname = new URL(request.url()).pathname;
      const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST'};
      if (request.method() === 'OPTIONS') return route.fulfill({status:204,headers});
      const send = (value,status=200) => route.fulfill({json:value,status,headers});
      if (pathname === '/health') return send({ok:true,proxy:{version:requirements.minProxyVersion},compatibility:{
        protocolVersion:requirements.protocolVersion,data:{state:'ready',version:'a'.repeat(64),schemaVersion:requirements.dataSchemaVersion,
          profileVersion:requirements.dataProfiles.at(-1),deliveryProfile:requirements.deliveryProfile,generatedAt:'2026-11-25T00:00:00Z'},
      }});
      if (pathname === '/skills/task-passport/status') {
        capabilities++;
        if (statusGate) await statusGate.promise;
        if (modern) return send({schemaVersions:[wire,modernWire],originals:[{schemaVersion:modernWire,skillVersion:'0.7.0',
          originalRevision:PASSPORT_V07_REVISION,collectorSha256:passportV07Scripts['task-passport/scripts/collect_flow.js'],
          rendererSha256:passportV07Scripts['task-passport/scripts/render_passport.js']}]});
        return send({schemaVersions:oldProxy ? [WIRE] : [WIRE,wire]});
      }
      if (pathname === runPath) {
        if (modern) {
          modernLaunches++;
          assert.equal(request.postDataJSON().schemaVersion,modernWire);
          assert.equal(request.postDataJSON().brief,'Меняем оплату счёта');
          return send({schemaVersion:modernWire,skillVersion:'0.7.0',id,status:'completed',result:{status:'draft',
            passport:{flowIds:['12:2'],title:'Оплата счёта',subtitle:'Макет',status:'Черновик',sections:[
              {name:'Паспорт',rows:[{label:'Флоу',source:'layout',value:'Оплата счёта'}]},
              {name:'Контекст',rows:[{label:'Откуда приходит пользователь',source:'missing',value:'Откуда открывается платёж?'}]},
            ]},questions:[],links:[],csv:'"Раздел","Информация"\n"Паспорт","Оплата счёта"'}});
        }
        launches++;
        assert.equal(request.postDataJSON().schemaVersion,wire);
        assert.equal(request.postDataJSON().brief,launches === 4
          ? 'Тип задачи: '+v05TaskType+'\n'+brief+'\nОткуда приходит пользователь: '+v05Origin : brief);
        assert.equal(request.postDataJSON().snapshot.screens[0].texts[0],'Комиссия 3 ₽');
        key = request.headers()['x-apollo-task-passport-key'];
        assert.match(key,/^[a-f0-9]{64}$/);
        if (launches === 1) return send({schemaVersion:wire,id,status:'completed',
          result:{status:'brief_insufficient',questions:['Зачем меняется подтверждение?']}});
        return send({schemaVersion:wire,id,status:'awaiting_approval'},202);
      }
      if (pathname === runPath+'/'+id) {
        assert.equal(request.headers()['x-apollo-task-passport-key'],key);
        const useV05 = launches >= 3;
        return send(issueDraft ? {schemaVersion:wire,id,status:'completed',
          ...(useV05 ? {skillVersion:'0.5.0',result:launches === 3 ? v05Draft : v05UnknownOnlyDraft} : {result:draft})} : {schemaVersion:wire,id,status:'awaiting_approval'});
      }
      return send({error:'SYNTHETIC_ROUTE_UNAVAILABLE'},503);
    });
    await page.setContent(html);
    await page.getByRole('navigation',{name:'Разделы Apollo'}).getByRole('button',{name:'Тулзы',exact:true}).click();
    const namesCard = page.getByRole('button',{name:'Переименовать слои и фреймы',exact:true});
    const namesDialog = page.getByRole('dialog',{name:'Переименовать слои и фреймы',exact:true});
    await namesCard.click();
    await namesDialog.getByRole('button',{name:'Проверить названия',exact:true}).click();
    await namesDialog.getByRole('button',{name:'Остановить',exact:true}).waitFor();
    await namesDialog.getByRole('button',{name:'Закрыть навык',exact:true}).click();
    const card = page.getByRole('button',{name:'Паспорт задачи',exact:true});
    const firstStatus=page.waitForResponse(response=>response.url().endsWith('/skills/task-passport/status'));
    statusGate=Promise.withResolvers();
    await card.click();
    const dialog = page.getByRole('dialog',{name:'Паспорт задачи',exact:true});
    await dialog.getByText('Проверяем подключение к Apollo Proxy…',{exact:true}).waitFor();
    assert.equal(await dialog.getByRole('textbox').count(),0);
    statusGate.resolve();
    statusGate=undefined;
    await firstStatus;
    const evidence = process.env.APOLLO_TASK_PASSPORT_EVIDENCE;
    const screenshot = async name => {
      if (evidence) {
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({path:path.join(evidence,'BRIEF-FORM-'+name+'.png'),animations:'disabled'});
      }
    };
    const start = dialog.getByRole('button',{name:'Собрать паспорт'});
    const inputs = ['Тип задачи','Цель бизнеса','Точка входа','Риски и ограничения','Условия и исключения']
      .map(label => dialog.getByRole('textbox',{name:label,exact:true}));
    const [typeInput,goalInput] = inputs;
    const values = ['',goal,'','',''];
    const csv = dialog.getByRole('button',{name:'Скачать CSV',exact:true});
    const downloads=dialog.getByRole('button',{name:'Скачать',exact:true});
    const downloadMenu=dialog.getByRole('group',{name:'Файлы паспорта задачи'});
    const openDownloads=()=>downloads.click();
    const diagnostic=async () => {
      await openDownloads();
      const [file]=await Promise.all([page.waitForEvent('download'),downloadMenu.getByRole('button',{name:'Скачать диагностику'}).click()]);
      return JSON.parse(await fs.readFile(await file.path(),'utf8'));
    };
    const save = dialog.getByRole('button',{name:'Добавить в Figma'});
    const clear = dialog.getByRole('button',{name:'Очистить форму'});
    await dialog.getByRole('alert').filter({hasText:'Обновите Apollo Proxy'}).waitFor();
    assert.equal(await dialog.getByRole('textbox').count(),0);
    oldProxy=false;
    await dialog.getByRole('button',{name:'Повторить',exact:true}).click();
    await typeInput.waitFor();
    assert.deepEqual(await Promise.all(inputs.map(input => input.getAttribute('required'))),[null,null,null,null,null]);
    assert.equal(await downloads.isDisabled(),true);
    assert.deepEqual(await Promise.all(inputs.map(input=>input.evaluate(node=>node.tagName))),Array(5).fill('TEXTAREA'));
    const originHint = await dialog.getByText('Откуда пользователь приходит и что видит до флоу?').boundingBox();
    const briefViewport = await dialog.locator('main').boundingBox();
    assert.ok(originHint.y+originHint.height <= briefViewport.y+briefViewport.height,
      'the three primary fields and their hints should fit above the action row');
    await screenshot('BRIEF');
    await start.click();
    assert.deepEqual(await Promise.all(inputs.map(input => input.getAttribute('aria-invalid'))),['true','true','true','false','false']);
    assert.equal(await typeInput.evaluate(node => node === document.activeElement),true);
    await screenshot('ERRORS');
    const words = goal.split(' ');
    for (const [value, message] of [
      [PLACEHOLDER.replace(/\n/g,' '),/своими словами/],
      [words.slice(0,14).join(' '),/15 слов/],
      [words.slice(0,10).join(' ')+' 10 20 30 40 50',/70%/],
    ]) {
      await goalInput.fill(value);
      await start.press('Enter');
      await dialog.getByRole('alert').filter({hasText:message}).waitFor();
      assert.equal(await goalInput.inputValue(),value);
      assert.equal(await goalInput.getAttribute('aria-invalid'),'true');
      assert.equal(await goalInput.evaluate(node => node === document.activeElement),true);
      assert.deepEqual([capabilities,launches,await page.evaluate(() => window.testPassportCaptures)],[2,0,0]);
    }
    for (const [index,input] of inputs.entries()) await input.fill(values[index]);
    oldProxy=true;
    await start.click();
    await dialog.getByRole('alert').filter({hasText:'Обновите Apollo Proxy'}).waitFor();
    assert.equal(await dialog.getByRole('textbox').count(),0);
    assert.deepEqual([capabilities,launches,await page.evaluate(() => window.testPassportCaptures)],[3,0,0]);
    oldProxy=false;
    await dialog.getByRole('button',{name:'Повторить',exact:true}).click();
    await goalInput.waitFor();
    assert.deepEqual(await Promise.all(inputs.map(input => input.inputValue())),values);
    await start.click();
    await dialog.getByText('Зачем меняется подтверждение?',{exact:true}).waitFor();
    assert.deepEqual(await Promise.all(inputs.map(input => input.inputValue())),values);
    assert.equal(await csv.count(),0);
    assert.equal(await dialog.getByRole('button',{name:'Скачать диагностику',exact:true}).isEnabled(),true);
    await screenshot('BRIEF-QUESTIONS');
    await start.click();
    await dialog.getByRole('button',{name:'Остановить'}).waitFor();
    await dialog.getByText('Подтвердите отправку данных флоу в Apollo Proxy.',{exact:true}).filter({visible:true}).last().waitFor();
    await dialog.getByRole('status',{name:''}).filter({hasText:'Подтвердите отправку'}).waitFor({state:'attached'});
    await screenshot('PROGRESS');
    assert.equal(await page.evaluate(() => window.testPassportSaved),undefined);
    await dialog.getByRole('button',{name:'Закрыть паспорт задачи'}).click();
    await namesCard.click();
    await namesDialog.getByRole('button',{name:'Остановить',exact:true}).click();
    await page.evaluate(() => window.releaseNamingCapture());
    await namesDialog.getByRole('button',{name:'Проверить названия',exact:true}).click();
    await page.waitForFunction(() => window.testNamingCaptures === 2);
    await namesDialog.getByRole('button',{name:'Закрыть навык',exact:true}).click();
    await card.click();
    issueDraft = true;
    const tab = name => dialog.getByRole('tab',{name,exact:true});
    const panel = dialog.getByRole('tabpanel');
    await panel.getByRole('heading',{name:'Паспорт',exact:true}).waitFor();
    assert.equal(await tab('Основное').getAttribute('aria-selected'),'true');
    assert.equal(await dialog.getByRole('tab').count(),5);

    assert.equal(await save.isDisabled(),true);
    await openDownloads();
    const download = page.waitForEvent('download');
    await csv.click();
    const exported = await download;
    assert.match(exported.suggestedFilename(),/\.csv$/);
    const legacyCsv = await fs.readFile(await exported.path(),'utf8');
    assert.ok(legacyCsv.startsWith('\ufeff"Раздел","Пункт","Значение","Источник","Цитата"\r\n'));
    assert.match(legacyCsv,/Комиссия 3 ₽/);
    assert.equal(await dialog.getByRole('group',{name:'Действия с файлом паспорта'}).count(),0);
    await dialog.getByText('Добавить паспорт в Figma можно после завершения другой операции Apollo.',{exact:true}).waitFor();
    await dialog.getByRole('button',{name:'Закрыть паспорт задачи'}).click();
    await namesCard.click();
    await namesDialog.getByRole('button',{name:'Остановить',exact:true}).click();
    await page.evaluate(() => window.releaseNamingCapture());
    await namesDialog.getByRole('button',{name:'Закрыть навык',exact:true}).click();
    await card.click();

    await panel.getByText('Черновик',{exact:true}).waitFor();
    const firstPanel = await panel.locator('.apollo-passport-panel').first().boundingBox();
    assert.deepEqual([firstPanel.x,firstPanel.y,firstPanel.width],[36,138,728]);
    const chip = await tab('Основное').evaluate(node => ({
      height:node.getBoundingClientRect().height, radius:getComputedStyle(node).borderRadius,
    }));
    assert.deepEqual(chip,{height:32,radius:'999px'});
    await screenshot('MAIN');
    await tab('Основное').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await tab('Флоу').getAttribute('aria-selected'),'true');
    await panel.getByText('Целевое действие').waitFor();
    await panel.getByText('Подтверждение → Готово',{exact:true}).waitFor();
    await panel.getByText('Прототип · Подтверждён',{exact:false}).waitFor();
    await panel.getByText('Расположение · Гипотеза',{exact:false}).waitFor();
    await screenshot('FLOW');
    await panel.getByText('Цитата из источника',{exact:true}).click();
    await panel.getByText('Комиссия 3 ₽',{exact:true}).waitFor();
    await tab('Для редактора').click();
    await panel.getByText('Комиссия 3 ₽',{exact:true}).waitFor();
    await screenshot('EDITOR');
    await tab('Для оценки').click();
    await panel.getByText('Экранов в выделении: 2.',{exact:true}).waitFor();
    await panel.getByRole('heading',{name:'Достаточность брифа'}).waitFor();
    assert.equal(await panel.getByText('Подтверждено',{exact:true}).count(),2);
    await screenshot('ASSESSMENT');
    await page.keyboard.press('End');
    assert.equal(await tab('Вопросы дизайнеру').getAttribute('aria-selected'),'true');
    const questions = panel.getByRole('listitem');
    assert.equal(await questions.count(),10);
    await panel.getByText('Когда отображается комиссия?').waitFor();
    await tab('Вопросы дизайнеру').click();
    await screenshot('QUESTIONS');
    const tenth = questions.nth(9);
    await tenth.scrollIntoViewIfNeeded();
    const number = await tenth.locator(':scope > span').evaluate(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const fragments = Array.from(range.getClientRects());
      const first = fragments[0];
      const halfLine = parseFloat(getComputedStyle(node).lineHeight)/2;
      const oneLine = Boolean(first && fragments.every(fragment => Math.abs(fragment.top-first.top)<halfLine));
      return {value:node.textContent,oneLine,width:node.getBoundingClientRect().width};
    });
    assert.deepEqual(number,{value:'10.',oneLine:true,width:32});
    await screenshot('QUESTIONS-10');
    await page.evaluate(() => window.postMessage({pluginMessage:{type:'selection',id:'other',pageId:'page',name:'Другая область',valid:true}},'*'));
    await tab('Основное').click();
    const flowRow=panel.getByText('Флоу',{exact:true}).locator('..');
    await flowRow.getByText('Из макета',{exact:true}).waitFor();
    await flowRow.getByRole('button',{name:'Оплата счёта',exact:true}).click();
    await page.waitForFunction(()=>window.testPassportFocused?.target==='flow');
    const savedBanner = dialog.locator('.apollo-passport-saved');
    assert.equal(await savedBanner.count(),0);
    await save.click();
    await savedBanner.getByRole('status').waitFor();
    assert.equal((await savedBanner.getByRole('status').textContent()).trim(),'Паспорт сохранён');
    await savedBanner.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode())));
    const jump = savedBanner.getByRole('button',{name:'Перейти к паспорту',exact:true});
    const savedLayout = await savedBanner.evaluate(node => {
      const banner = node.getBoundingClientRect();
      const passport = node.nextElementSibling.querySelector('.apollo-passport-panel').getBoundingClientRect();
      const button = node.querySelector('button').getBoundingClientRect();
      const images = Array.from(node.querySelectorAll('img'),image => [image.naturalWidth,image.naturalHeight]);
      return {height:banner.height,gap:passport.top-banner.bottom,widthMatches:banner.width===passport.width,
        button:[button.width,button.height],images};
    });
    assert.deepEqual(savedLayout,{height:66,gap:10,widthMatches:true,button:[24,24],images:[[40,40],[16,16]]});
    await screenshot('SAVED');
    await jump.focus();
    await jump.press('Enter');
    await page.waitForFunction(()=>window.testPassportFocused?.target==='passport');
    const diag=await diagnostic();
    assert.equal(diag.lastAttempt.status,'completed');
    assert(!JSON.stringify(diag).includes('Комиссия 3 ₽'));
    assert.equal(await page.evaluate(() => window.testPassportSaved.captureId),'synthetic-capture');
    await dialog.getByRole('button',{name:'Новый паспорт'}).click();
    assert.equal(await savedBanner.count(),0);
    assert.deepEqual(await Promise.all(inputs.map(input => input.inputValue())),values);
    await clear.waitFor();
    await screenshot('REUSE');
    await page.evaluate(() => window.postMessage({pluginMessage:{type:'selection',id:'empty',pageId:'page',name:'',valid:false}},'*'));
    await dialog.getByText('Выделите секцию, группу или экраны в Figma.').waitFor();
    assert.equal(await start.isDisabled(),true);
    await screenshot('NO-SELECTION');
    await page.evaluate(() => window.postMessage({pluginMessage:{type:'selection',id:'sel2',pageId:'page',name:'Оплата счёта',valid:true}},'*'));
    await clear.click();
    assert.deepEqual(await Promise.all(inputs.map(input => input.inputValue())),['','','','','']);
    assert.equal(await typeInput.evaluate(node => node === document.activeElement),true);
    await start.click();
    assert.equal(launches,2);
    for (const [index,input] of inputs.entries()) await input.fill(values[index]);
    await start.click();
    await panel.getByRole('heading',{name:'Паспорт',exact:true}).waitFor();
    assert.equal(await tab('Основное').getAttribute('aria-selected'),'true');
    assert.equal(launches,3);
    await tab('Флоу').click();
    const v05Flow = panel.locator('section').first();
    const v05Actions = v05Flow.getByText('Целевое действие',{exact:true}).locator('..').locator('dd > span');
    assert.deepEqual(await v05Actions.allTextContents(),['Оплатить счёт','Скачать выписку']);
    assert.equal(await v05Flow.getByText(v05Story,{exact:true}).textContent(),v05Story);
    assert.equal(await v05Flow.getByText(v05Unknown,{exact:true}).textContent(),v05Unknown);
    const confirmed = panel.getByRole('heading',{name:'Подтверждённые переходы'}).locator('..');
    const hypotheses = panel.getByRole('heading',{name:'Гипотезы о переходах'}).locator('..');
    await confirmed.getByText('Подтверждение → Готово',{exact:true}).waitFor();
    await hypotheses.getByText('Стрелка · Гипотеза',{exact:false}).waitFor();
    assert.equal(await panel.getByText(/Расположение · Гипотеза/).count(),0);
    await screenshot('V05-FLOW');
    await tab('Вопросы дизайнеру').click();
    await panel.getByText(v05Question,{exact:true}).waitFor();
    await screenshot('V05-QUESTIONS');
    await openDownloads();
    const v05Download = page.waitForEvent('download');
    await csv.click();
    const v05Csv = await fs.readFile(await (await v05Download).path(),'utf8');
    assert.ok(v05Csv.startsWith('\ufeff"Раздел","Информация"\r\n'));
    assert.ok(v05Csv.includes(v05Story.replaceAll('"','""')));
    assert.ok(v05Csv.includes('– Оплатить счёт'));
    assert.ok(v05Csv.includes('– Скачать выписку'));
    assert.ok(v05Csv.includes(`"Вопросы дизайнеру","'=1+1"`));
    await dialog.getByRole('button',{name:'Новый паспорт'}).click();
    await typeInput.fill(v05TaskType);
    await inputs[2].fill(v05Origin);
    await start.click();
    await tab('Флоу').click();
    assert.equal(launches,4);
    assert.equal(await confirmed.count()+await hypotheses.count(),0);
    await panel.getByText(v05Unknown,{exact:true}).waitFor();
    await tab('Для оценки').click();
    const readiness = panel.getByRole('heading',{name:'Достаточность брифа'}).locator('..');
    assert.equal(await readiness.getByText('Подтверждено',{exact:true}).count(),5);
    assert.equal(await readiness.locator('p').textContent(),'Контекст требует уточнения.');
    await tab('Вопросы дизайнеру').click();
    await panel.getByText(v05Question,{exact:true}).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await card.evaluate(node => node === document.activeElement),true);
    modern=true;
    await page.evaluate(() => window.postMessage({pluginMessage:{type:'selection',id:'empty-modern',pageId:'page',valid:false}},'*'));
    await card.click();
    statusGate=Promise.withResolvers();
    await dialog.getByRole('button',{name:'Новый паспорт'}).click();
    await dialog.getByText('Проверяем подключение к Apollo Proxy…',{exact:true}).waitFor();
    assert.equal(await dialog.getByRole('textbox').count(),0);
    assert.equal(await start.isDisabled(),true);
    statusGate.resolve();
    statusGate=undefined;
    const freeInput=dialog.getByRole('textbox',{name:'Бриф дизайнера'});
    await freeInput.waitFor();
    assert.equal(await dialog.getByRole('textbox').count(),1);
    await clear.click();
    assert.equal(await freeInput.inputValue(),'');
    const freeLayout = await freeInput.evaluate(input => {
      const rect = input.getBoundingClientRect();
      const brief = input.closest('section').getBoundingClientRect();
      const content = input.closest('main').getBoundingClientRect();
      return {height:rect.height,gap:content.bottom-brief.bottom};
    });
    assert.ok(freeLayout.height>=160,JSON.stringify(freeLayout));
    assert.ok(Math.abs(freeLayout.gap)<1,JSON.stringify(freeLayout));
    await screenshot('FREE-BRIEF');
    const longBrief = Array.from({length:40},(_,index) => 'Строка '+index+' с подробностями задачи.').join('\n');
    await freeInput.fill(longBrief);
    assert.equal(await freeInput.inputValue(),longBrief);
    assert.ok(await freeInput.evaluate(input => input.scrollHeight>input.clientHeight));
    await freeInput.fill('asdf');
    await start.click();
    assert.equal(modernLaunches,0);
    assert.equal(await freeInput.inputValue(),'asdf');
    assert.equal(await freeInput.evaluate(node=>document.activeElement===node),true);
    await freeInput.fill('Меняем оплату счёта');
    await start.click();
    await panel.getByText('Откуда открывается платёж?',{exact:true}).waitFor();
    assert.equal(modernLaunches,1);
    assert.equal(await tab('Для оценки').count(),0);
    assert.equal(await dialog.getByText('Не указано',{exact:true}).count(),0);
    assert.equal(await page.evaluate(()=>!!window.testPassportV07Capture),true);
    assert.deepEqual(errors,[]);
    console.log('Task Passport at 800 × 860: legacy and 0.7 form, preflight, keyboard, sparse result, CSV and guarded save passed.');
  } finally { await browser.close(); }
}
run().catch(error => {console.error(error);process.exitCode = 1;});
