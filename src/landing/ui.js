'use strict';
const {createOpaqueId}=require('../design-check/opaque-id');
const assets=require('../design-check/assets');
const {parseInlineTokens}=require('../design-check/markdown-inline');
const historyIcons=require('./assets/history-icons.json');
const {mountGenerationSelect,styleGenerationSettings}=require('../GenerationSelect');
require('./ui.css');
const FLOW='direct-cli-mcp-v1';
const LANDING_SKILL='ab-generate-custom-landing';
const WORKING=new Set(['running']);
const uuid=()=>{try{if(typeof globalThis.crypto?.randomUUID==='function')return globalThis.crypto.randomUUID();}catch{}return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const n=Math.floor(Math.random()*16);return (c==='x'?n:(n&3)|8).toString(16);});};
const BUILD=typeof __APOLLO_STATIC_REVIEW_BUILD_INPUTS_SHA__==='string'?__APOLLO_STATIC_REVIEW_BUILD_INPUTS_SHA__:null;
const errors={AGENT_ROUTING_TIMEOUT:'Не удалось подключить модель за отведённое время. План и прочитанные источники сохранены; можно продолжить в этом чате.',LANDING_PREPARATION_BUDGET:'Подготовка заняла отведённые ей шаги. План сохранён; недостающие данные сохранены в логах. Можно продолжить в этом чате.',LANDING_NATIVE_EVIDENCE_REQUIRED:'Для проверки структуры лендинга обновите Apollo. План и созданная область сохранены.',AGENT_MODEL_CAPACITY:'Модель временно перегружена. Выполненные шаги сохранены. Продолжите позже в этом чате.',LANDING_PROXY_UPDATE_REQUIRED:'Для создания лендинга в текущем файле и выбранной секции обновите Apollo Proxy.',LANDING_CONTEXT_CHANGED:'Этот чат связан с другой страницей или файлом Figma. Вернитесь к макету или начните новый чат.',LANDING_SECTION_UNAVAILABLE:'Выбранная секция недоступна. Выберите место в настройках экрана.',LANDING_FILE_CONTEXT_UNAVAILABLE:'Вставьте ссылку на текущий файл Figma в сообщение и отправьте его снова. Бриф сохранён.',LANDING_NO_PROGRESS:'Подготовка повторяет чтение без новых данных. Подтверждённый контекст сохранён; можно продолжить в этом чате.',LANDING_STEP_BUDGET:'Подготовка не завершилась за один проход. История сохранена; можно продолжить в этом чате.',LANDING_SKILL_UNAVAILABLE:'Выбранный навык недоступен в данных Proxy. Обновите данные или начните новый чат с доступным навыком.',LANDING_DATA_REQUIRED:'Подключите пакет данных в Proxy.',LANDING_WORKFLOW_REQUIRED:'Для лендингов нужна новая совместимая сборка Proxy.',LANDING_REQUIRED_KNOWLEDGE_MISSING:'В пакете не хватает правил лендингов. Обновите данные Proxy.',LANDING_PROVIDER_UNSUPPORTED:'Для этого сценария выберите Codex в Proxy.',LANDING_CANVAS_STALE:'Макет или его принадлежность изменились. Результат сохранён.',LANDING_OUTSIDE_CHANGED:'Во время сборки изменилось окружение макета. Результат сохранён.',LANDING_UNREQUESTED_CONTENT_CHANGED:'Изменилась секция вне порученной правки. Работа остановлена, макет сохранён.',LANDING_RESULT_INCOMPLETE:'Сборка пока неполная. Можно продолжить в этом чате.',LANDING_REVISION_STALE:'Состояние чата обновилось. Загружаем текущую версию.',LANDING_BUSY:'Дождитесь завершения текущей сборки или остановите её.'};
Object.assign(errors,{LANDING_NATIVE_EXECUTOR_REQUIRED:'Для сборки каркаса обновите Apollo: установленный плагин не поддерживает новый порядок.',LANDING_STRUCTURE_APPROVAL_STALE:'Каркас или его версия изменились. Подтверждение не принято; макет сохранён.',LANDING_STRUCTURE_APPROVAL_REQUIRED:'Сначала подтверди структуру макета.',LANDING_STRUCTURE_CHANGES_REQUIRED:'Сначала опиши, что нужно изменить в структуре.',LANDING_APPROVED_STRUCTURE_CHANGED:'Подтверждённая структура изменилась. Наполнение остановлено; макет сохранён.',LANDING_RESUME_SOURCE_CHANGED:'Источники этого прогона изменились. История и макет сохранены; продолжение по прежнему плану остановлено.',LANDING_WRITE_NOT_OBSERVED:'Figma ещё не подтвердила созданный блок. Запись не повторялась; история и макет сохранены.',LANDING_NATIVE_API_BINDING_REQUIRED:'Не удалось связать настройки блока с его фактическим API. Подробности и план сохранены.',LANDING_READBACK_TOO_LARGE:'Снимок макета превысил допустимый размер. Макет сохранён, неполная проверка не принята.',LANDING_READBACK_UNSTABLE:'Макет изменился во время чтения. Получаем свежий снимок.'});
Object.assign(errors,{LANDING_DIRECT_SKILL_REQUIRED:'Для прямой генерации обновите Proxy и пакет навыка.',LANDING_LEGACY_FLOW_RETIRED:'Прежний механизм отключён. История сохранена; начни новый чат.',LANDING_PREVIOUS_RUN_ACTIVE:'Предыдущий процесс CLI ещё может работать. Дождись его завершения перед продолжением.',LANDING_CONTEXT_TIMEOUT:'Не удалось прочитать контекст файла. Переоткрой раздел генерации.',LANDING_DATA_STALE:'Источники этого чата изменились. Макет сохранён; начни новый чат на текущем пакете.',LANDING_TARGET_UNCONFIRMED:'CLI не подтвердил фактический корень макета. Подробности сохранены.',LANDING_TARGET_CHANGED:'Принадлежность или корень макета изменились. Запись остановлена.',AGENT_SESSION_INVALID:'Не удалось подтвердить CLI-сессию. История и макет сохранены.'});
function appendMessageInline(parent,text,depth=0){
 if(depth>=16){parent.append(document.createTextNode(text));return;}
 const tags={link:'a',strong:'strong',em:'em',code:'code',break:'br'};
 for(const token of parseInlineTokens(text)){
  const tag=tags[token.type];
  if(!tag||token.type==='link'&&!token.href){parent.append(document.createTextNode(token.text));continue;}
  const node=document.createElement(tag);
  if(token.type==='link'){node.href=token.href;node.target='_blank';node.rel='noopener noreferrer';}
  if(token.type==='code'||token.type==='link')node.textContent=token.text;
  else if(token.type!=='break')appendMessageInline(node,token.text,depth+1);
  parent.append(node);
 }
}
function mountLanding({root,send,isUnavailable=()=>false,isVisible=()=>true,readPlatform=()=> 'Desktop',onBusy=()=>{},request=fetch,beforeOperation,telemetry=null}){
 root.classList.add('landing-workspace');root.innerHTML=`
  <h2 class="design-check-sr-only">Генерация</h2>
  <button type="button" class="landing-history-icon landing-history-launch" data-history-toggle aria-label="История чатов" aria-haspopup="dialog" aria-expanded="false" aria-controls="landing-history"><img alt="" data-history-icon></button>
  <div class="landing-content" data-content>
  <div class="landing-empty" data-start><h3>Что создадим?</h3><p>Опиши задачу — уточним детали<br>и соберём макет в этом файле Figma</p></div>
  <div class="landing-conversation" data-conversation><div data-messages role="log" aria-label="Диалог о макете" aria-live="polite" aria-relevant="additions"></div><section data-structure hidden aria-label="Подтверждение структуры"><div class="landing-structure-actions"><button type="button" data-structure-approve>Структура подходит</button><button type="button" data-structure-revise>Изменить структуру</button></div></section></div>
  <p class="landing-notice" data-status role="status" aria-live="polite"></p>
  <div class="landing-chat-actions" data-chat-actions hidden><a href="#" data-export>Скачать логи</a><a data-layout-link target="_blank" rel="noopener noreferrer" hidden>Показать макет</a></div>
  <form class="landing-composer generation-prompt-form" data-form>
   <div class="apollo-message-field"><label class="design-check-sr-only" for="generation-prompt">Бриф или уточнение</label><textarea id="generation-prompt" data-input rows="1" maxlength="32000" placeholder="Опиши задачу"></textarea><button type="submit" class="generation-send" data-submit aria-label="Отправить сообщение" title="Отправить сообщение"><img data-send-icon width="24" height="24" alt=""></button><button type="button" class="generation-send is-stop" data-stop hidden aria-label="Остановить" title="Остановить"><svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" /></svg></button></div>
   <div class="apollo-generation-options"><button type="button" class="apollo-new-chat" data-new><span class="apollo-option-icon"><span class="apollo-option-plus" data-plus></span></span><span>Новый чат</span></button><div class="apollo-generation-options-right"><select data-kind aria-label="Что генерируем"><option value="ab-generate-custom-landing">Лендинг</option></select><div data-kind-picker></div><div class="landing-settings"><button type="button" data-settings-toggle aria-expanded="false" aria-controls="landing-screen-settings"><span>Настройки экрана</span><span class="apollo-option-icon"><span class="apollo-option-chevron" data-chevron></span></span></button><div id="landing-screen-settings" data-screen-settings hidden><label>Где собрать лендинг?<select data-placement aria-label="Место лендинга"><option value="new">Создать новую секцию</option></select></label><p data-platform>Desktop · текущий файл Figma</p></div></div></div></div>
  </form>
  </div>
  <div class="landing-history-layer" data-history-layer hidden>
   <div class="landing-history-backdrop" data-history-backdrop aria-hidden="true"></div>
   <section id="landing-history" class="landing-history-panel" role="dialog" aria-labelledby="landing-history-title">
    <header class="landing-history-header"><h3 id="landing-history-title">История чатов</h3><button type="button" class="landing-history-icon" data-history-close aria-label="Закрыть историю"><img alt="" data-history-close-icon></button></header>
    <div class="landing-history-actions"><button type="button" class="landing-history-new" data-history-new>Новый чат<img alt="" data-history-plus></button></div>
    <div class="landing-history-scroll">
     <ul class="landing-history-list" data-history-list aria-label="Сохранённые чаты"></ul>
     <p class="landing-history-note" data-history-empty hidden>Сохранённых чатов пока нет.</p>
     <details class="landing-details landing-history-legacy"><summary>История прежней генерации</summary><div data-legacy></div><button type="button" data-load-legacy>Загрузить историю</button></details>
    </div>
    <p class="landing-history-note landing-history-status" data-history-note role="status"></p>
   </section>
  </div>`;
 let telemetryActivity=null,telemetryParent=null;
 function startTelemetry(operation){try{telemetryActivity?.finish('interrupted');telemetryActivity=telemetry?.begin('landing',operation,{parentId:telemetryParent,platform:readPlatform()});}catch(_){}}
 function finishTelemetry(status,metrics={}){try{telemetryActivity?.finish(status,metrics);if(telemetryActivity)telemetryParent=telemetryActivity.id;}catch(_){}telemetryActivity=null;}
 const $=name=>root.querySelector('[data-'+name+']'),tickets=new Map();let chat=null,available=false,busy=false,inFlight=false,closed=false,initialized=false,version=0,timer=null,nativeContext=null,linkedContext=null,lastMessages='',lastRelease='',activeNewId=null,lastError=null,placementChosen=false,skillRegistry=false,retryDelay=500,canDelete=false,deleting=false,selectedAnswer=null;
 const deleteRevisions=new Map();
 $('send-icon').src=assets.sendCircle;$('plus').style.maskImage='url("'+assets.newChat+'")';$('chevron').style.maskImage='url("'+assets.chevron+'")';
 $('history-icon').src=historyIcons.history;$('history-close-icon').src=historyIcons.close;$('history-plus').src=historyIcons.plus;
 styleGenerationSettings($('screen-settings'),$('settings-toggle'));
 const kindPicker=mountGenerationSelect({host:$('kind-picker'),select:$('kind'),onOpen:()=>settings(false)});
 const historyDate=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short'});
 let historyRevision=0;
 function historyOpen(open,restoreFocus=true){
  const layer=$('history-layer'),trigger=$('history-toggle');
  const isOpen=!layer.hidden;if(open===isOpen)return;
  if(open){settings(false);kindPicker.close(false);$('history-note').textContent='';}
  layer.hidden=!open;$('content').inert=open;trigger.tabIndex=open?-1:0;
  trigger.setAttribute('aria-expanded',String(open));
  if(open){controls();$('history-close').focus();void history().catch(()=>{if(!closed&&!layer.hidden)$('history-note').textContent='Не удалось обновить историю. Открой её снова.';});}
  else if(restoreFocus)trigger.focus();
 }
 $('history-toggle').onclick=()=>historyOpen(true);
 $('history-close').onclick=()=>historyOpen(false);
 $('history-backdrop').onclick=()=>historyOpen(false);
 function settings(open){$('screen-settings').hidden=!open;$('settings-toggle').setAttribute('aria-expanded',String(open));}
 function updateContext(value){if(linkedContext&&linkedContext.pageId!==value.pageId)linkedContext=null;nativeContext=value;const select=$('placement'),previous=select.value;select.replaceChildren(new Option('Создать новую секцию','new'));for(const section of value.sections||[])select.append(new Option('В секции: '+section.name,'section:'+section.id));select.value=placementChosen&&Array.from(select.options).some(o=>o.value===previous)?previous:value.selectedSectionId?'section:'+value.selectedSectionId:'new';}
 function updateSkills(info){
  const select=$('kind'),previous=chat?.skillId||select.value;
  skillRegistry=Array.isArray(info.skills);
  const skills=skillRegistry?info.skills.filter(skill=>typeof skill?.id==='string'&&/^[a-z0-9][a-z0-9-]{0,79}$/.test(skill.id)&&typeof skill.name==='string'&&skill.name.length):[{id:LANDING_SKILL,name:'Лендинг'}];
  select.replaceChildren(...skills.map(skill=>{const option=new Option(skill.name,skill.id);return option;}));
  select.value=skills.some(skill=>skill.id===previous)?previous:skills.some(skill=>skill.id===info.defaultSkillId)?info.defaultSkillId:skills[0]?.id||'';
 }
 function selectChatSkill(){
  const select=$('kind'),id=chat?.skillId||LANDING_SKILL;
  if(!Array.from(select.options).some(option=>option.value===id)){const option=new Option(chat.skillName||'Недоступный навык',id);option.dataset.historical='true';select.append(option);}
  select.value=id;kindPicker.refresh();
 }
 function placement(){const value=$('placement').value;return value.startsWith('section:')?{mode:'section',sectionId:value.slice(8)}:{mode:'new-section',sectionId:null};}
 const outside=event=>{if(!$('settings-toggle').parentNode.contains(event.target))settings(false);};
 const escape=event=>{
  if(event.key!=='Escape'||event.defaultPrevented)return;
  if(!$('history-layer').hidden){event.preventDefault();historyOpen(false);return;}
  if(!$('screen-settings').hidden){event.preventDefault();settings(false);$('settings-toggle').focus();}
 };
 document.addEventListener('pointerdown',outside);root.addEventListener('keydown',escape);$('settings-toggle').onclick=async()=>{kindPicker.close(false);const open=$('screen-settings').hidden,token=version;if(open&&!chat){try{const value=await context();if(token!==version)return;updateContext(value);}catch{notice('Не удалось прочитать текущую страницу Figma.');return;}}settings(open);};
 const legacy=require('../generation/session/client').createSessionClient(send);
 function readCanvasContext(){return new Promise((resolve,reject)=>{const requestId='landing:'+createOpaqueId(),operation='context',t=setTimeout(()=>{tickets.delete(requestId);reject(Object.assign(Error('LANDING_CONTEXT_TIMEOUT'),{code:'LANDING_CONTEXT_TIMEOUT'}));},30000);tickets.set(requestId,{operation,resolve,reject,t});try{send({type:'landing-canvas',requestId,operation,payload:{}});}catch(e){clearTimeout(t);tickets.delete(requestId);reject(e);}});}
 async function api(route,body){const abort=new AbortController(),t=setTimeout(()=>abort.abort(),15000);let serverError=false;try{const response=await (telemetry?telemetry.request(body!==undefined?telemetryActivity:null,'http://localhost:3001/landing/'+route,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:abort.signal}):request('http://localhost:3001/landing/'+route,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:abort.signal}));const value=await response.json();if(!response.ok||value.success!==true){serverError=true;const code=value.code||'LANDING_PROXY_UNAVAILABLE';throw Object.assign(Error(code),{code,retryable:['LANDING_PROXY_UNAVAILABLE','LANDING_UNAVAILABLE'].includes(code)});}return value;}catch(e){if(!e.code)e.code='LANDING_PROXY_UNAVAILABLE';if(!serverError)e.retryable=true;throw e;}finally{clearTimeout(t);}}
 async function context(){const value=await readCanvasContext();if(BUILD&&value.buildId!==BUILD)throw Object.assign(Error('LANDING_PLUGIN_RELOAD_REQUIRED'),{code:'LANDING_PLUGIN_RELOAD_REQUIRED'});return value;}
 function fileKey(){return nativeContext?.fileKey||(linkedContext?.pageId===nativeContext?.pageId?linkedContext?.fileKey:null)||null;}
 function fileKeyFromMessage(text){
  const keys=new Set();for(const match of text.matchAll(/https:\/\/[^\s<>"']+/g)){try{const url=new URL(match[0]),key=/^\/(?:design|file)\/([A-Za-z0-9_-]{6,128})(?:\/|$)/.exec(url.pathname);if(['figma.com','www.figma.com'].includes(url.hostname)&&!url.username&&!url.password&&!url.port&&key)keys.add(key[1]);}catch{}}
  return keys.size===1?Array.from(keys)[0]:null;
 }
 function notice(text){const target=$('history-layer').hidden?'status':'history-note';$(target).textContent=text;}
 function controls(){
  const working=Boolean(chat&&WORKING.has(chat.status)),locked=inFlight||working;
  if(busy!==locked){busy=locked;onBusy(busy);}
  const unsupported=!['Desktop','desktop'].includes(readPlatform());
  $('start').hidden=Boolean(chat?.messages.length);$('chat-actions').hidden=!chat;$('history-toggle').disabled=locked;$('history-new').disabled=locked;$('new').disabled=locked;$('kind').disabled=locked||Boolean(chat);$('placement').disabled=locked||Boolean(chat);$('settings-toggle').disabled=locked;
  for(const button of $('history-list').querySelectorAll('[data-open-chat]')){
   button.disabled=locked;
   if(button.dataset.openChat===chat?.id)button.setAttribute('aria-current','true');else button.removeAttribute('aria-current');
  }
  for(const button of $('history-list').querySelectorAll('[data-delete-chat]'))button.disabled=locked||button.dataset.working==='true'||isUnavailable();
  $('input').disabled=locked||!available||isUnavailable()||unsupported||Boolean(chat?.historical);
  for(const group of root.querySelectorAll('[data-question-message]'))group.disabled=$('input').disabled||chat?.status!=='needs-input'||group.dataset.questionChat!==chat?.id||group.dataset.questionMessage!==chat?.messages.at(-1)?.id;
  $('submit').disabled=locked||!available||isUnavailable()||unsupported||Boolean(chat?.historical)||!$('input').value.trim();
  $('submit').hidden=working;$('submit').setAttribute('aria-label','Отправить сообщение');
  $('stop').hidden=!locked||deleting;$('stop').disabled=false;$('input').setAttribute('aria-busy',String(working));
  $('structure').hidden=chat?.status!=='needs-structure-approval';$('structure-approve').disabled=locked||!available||isUnavailable()||unsupported||Boolean(chat?.historical);$('structure-revise').disabled=$('structure-approve').disabled;
  $('input').placeholder=chat?.status==='needs-structure-approval'?'Подтверди структуру или опиши правки':chat?.status==='needs-structure-changes'?'Что изменить в структуре?':root.querySelector('[data-question-message]:not(:disabled)')?'Выбери вариант или напиши свой ответ':'Опиши задачу';
  const layoutId=chat?.result?.rootNodeId||chat?.target?.rootNodeId,layoutFileKey=chat?.context?.fileKey||chat?.target?.fileKey;
  const hasLayout=typeof layoutId==='string'&&Boolean(layoutId)&&typeof layoutFileKey==='string'&&Boolean(layoutFileKey);
  $('layout-link').hidden=!hasLayout;
  if(hasLayout)$('layout-link').href='https://www.figma.com/design/'+encodeURIComponent(layoutFileKey)+'/Apollo?node-id='+encodeURIComponent(layoutId);else $('layout-link').removeAttribute('href');
  $('platform').textContent=unsupported?'Пока доступен только Desktop':'Desktop · текущий файл Figma';
 }
 function message(role,text,choice=null,messageId=''){
  const article=document.createElement('article'),heading=document.createElement('h3');article.className='landing-message landing-message-'+role;heading.textContent=role==='user'?'Вы':'Apollo';article.append(heading);
  const question=role==='assistant'&&choice&&typeof choice.context==='string'&&typeof choice.text==='string'&&Array.isArray(choice.options)&&choice.options.length>=2&&choice.options.length<=4&&choice.options.every(option=>option&&typeof option.label==='string'&&typeof option.description==='string')?choice:null;
  for(const paragraph of String(question?question.context:text??'').replace(/\r\n?/g,'\n').split(/\n[ \t]*\n/)){const p=document.createElement('p');appendMessageInline(p,paragraph);article.append(p);}
  if(question){
   const group=document.createElement('fieldset'),legend=document.createElement('legend'),name=uuid(),chatId=chat?.id;group.className='landing-question';group.dataset.questionMessage=messageId;group.dataset.questionChat=chatId||'';group.disabled=true;legend.textContent=question.text;group.append(legend);
   question.options.forEach((option,index)=>{
    const label=document.createElement('label'),radio=document.createElement('input'),copy=document.createElement('span'),title=document.createElement('strong'),description=document.createElement('span');label.className='landing-question-option';radio.type='radio';radio.name=name;radio.value=String(index);title.textContent=option.label;description.textContent=option.description;description.className='landing-question-description';copy.append(title,description);label.append(radio,copy);group.append(label);
    radio.onchange=()=>{if(closed||inFlight||isUnavailable()||$('input').disabled||!radio.checked||!group.isConnected||group.disabled||chat?.id!==chatId||chat?.status!=='needs-input'||chat?.messages.at(-1)?.id!==messageId)return;const text=question.text+'\nОтвет: '+option.label+(option.description?' — '+option.description:'');selectedAnswer={messageId,text};$('input').value=text;$('input').dispatchEvent(new Event('input',{bubbles:true}));};
   });article.append(group);
  }
  return article;
 }
 function render(){
  if(chat){const signature=JSON.stringify(chat.messages);if(signature!==lastMessages){const nearEnd=$('conversation').scrollHeight-$('conversation').scrollTop-$('conversation').clientHeight<64;$('messages').replaceChildren(...chat.messages.map(m=>message(m.role,m.text,m.question,m.id)));lastMessages=signature;if(nearEnd)$('conversation').scrollTop=$('conversation').scrollHeight;}
   const error=chat.historical?null:chat.error||lastError;notice(error?error.retryable?'Нет связи с Proxy. Повторяем подключение; макет сохранён.':errors[error.code]||'Сборка прервана. История и макет сохранены; подробности — в логах.':chat.messages.at(-1)?.role==='assistant'&&chat.messages.at(-1)?.text===chat.message?'':chat.message||'');
  }controls();
 }
 function acceptChat(next,replacing=false){if(!next||next.schemaVersion!=='apollo.landing-chat.v1'||!Array.isArray(next.messages)||!Number.isSafeInteger(next.sequence)||!replacing&&chat&&(next.id!==chat.id||next.sequence<chat.sequence))throw Object.assign(Error('LANDING_RESPONSE_INVALID'),{code:'LANDING_RESPONSE_INVALID'});
  if(selectedAnswer&&(replacing||next.messages.at(-1)?.id!==selectedAnswer.messageId)){if($('input').value===selectedAnswer.text){$('input').value='';$('input').style.height='48px';}selectedAnswer=null;}chat=next;
  if(replacing){lastError=null;historyOpen(false,false);}
  retryDelay=500;if(lastError?.retryable)lastError=null;selectChatSkill();render();
  if(telemetryActivity&&telemetryActivity.accepted&&!WORKING.has(chat.status)){const confirmed=!!chat.result?.rootNodeId&&chat.result.revision===chat.revision&&typeof chat.result.readbackHash==='string';const stage=chat.status==='needs-structure-approval'?'structure':chat.status==='needs-input'?'question':confirmed?'figma-result':chat.status;finishTelemetry(chat.status==='cancelled'?'cancelled':chat.status==='interrupted'?'interrupted':chat.status==='failed'?'failed':chat.status==='needs-verification'?'partial':'completed',{output_stage:stage,generated:confirmed?1:null});}
 }
 async function releaseIfTerminal(){if(chat&&!WORKING.has(chat.status)&&lastRelease!==chat.id+':'+chat.revision){lastRelease=chat.id+':'+chat.revision;await history();}}
 function schedule(){clearTimeout(timer);if(!closed&&chat&&WORKING.has(chat.status))timer=setTimeout(()=>void poll(),retryDelay);}
 async function poll(){
  if(!chat||closed)return;const token=version,id=chat.id;
  try{const value=await api('chats/'+id);if(token!==version)return;acceptChat(value.chat);
   if(!WORKING.has(chat.status))await releaseIfTerminal();
  }catch(e){if(token===version){lastError={code:e.code||e.message,retryable:true};retryDelay=Math.min(5000,retryDelay*2);notice('Нет связи с Proxy. Повторяем подключение; макет сохранён.');}}
  finally{if(token===version)schedule();}
 }
 async function history(){
  const revision=++historyRevision,value=await api('chats');
  if(closed||revision!==historyRevision)return;
  if(!Array.isArray(value.chats)||value.chats.some(item=>typeof item?.id!=='string'||!item.id.trim()))throw Error('LANDING_RESPONSE_INVALID');
  const list=$('history-list'),focused=document.activeElement;
  const rows=value.chats.map(item=>{
   const title=item.title||'Новый чат',preview=document.createElement('span'),open=document.createElement('button'),row=document.createElement('li');
   row.className='landing-history-row';open.type='button';open.className='landing-history-open';open.dataset.openChat=item.id;
   preview.textContent=(typeof item.lastMessagePreview==='string'&&item.lastMessagePreview.trim())||title;preview.className='landing-history-preview';open.append(preview);
   const date=new Date(item.updatedAt);
   if(Number.isFinite(date.valueOf())){const time=document.createElement('time');time.dateTime=date.toISOString();time.textContent=historyDate.format(date);open.append(time);}
   open.onclick=()=>selectChat(item.id);row.append(open);
   if(canDelete){
    const remove=document.createElement('button'),icon=document.createElement('img');
    remove.type='button';remove.className='generation-history-remove';remove.dataset.deleteChat=item.id;remove.dataset.working=String(WORKING.has(item.status));remove.setAttribute('aria-label','Удалить чат из истории: '+title);
    icon.src=historyIcons.trash;icon.alt='';remove.append(icon);
    remove.onclick=()=>deleteChat(remove);row.append(remove);
   }
   return row;
  });
  list.replaceChildren(...rows);$('history-empty').hidden=rows.length!==0;controls();
  if(focused?.dataset.openChat||focused?.dataset.deleteChat){
   const key=focused.dataset.openChat?'openChat':'deleteChat';
   Array.from(list.querySelectorAll('button')).find(button=>button.dataset[key]===focused.dataset[key])?.focus();
  }
  return value.chats;
 }
 function reset(closeHistory=true){finishTelemetry('interrupted');telemetryParent=null;selectedAnswer=null;settings(false);if(closeHistory)historyOpen(false,false);placementChosen=false;version++;clearTimeout(timer);chat=null;for(const option of Array.from($('kind').options))if(option.dataset.historical)option.remove();if(!$('kind').value&&$('kind').options.length)$('kind').selectedIndex=0;kindPicker.refresh();activeNewId=null;lastMessages='';retryDelay=500;lastError=null;$('messages').replaceChildren();$('input').value='';$('input').style.height='48px';notice(available?'':'Для генерации нужны совместимые Proxy и данные.');controls();}
 function newChat(){reset();if(!$('input').disabled)$('input').focus();else $('history-toggle').focus();}
 $('new').onclick=newChat;$('history-new').onclick=newChat;
 async function selectChat(id){
  if(inFlight||WORKING.has(chat?.status))return;
  const token=++version;inFlight=true;controls();
  try{
   const value=await api('chats/'+id);if(token!==version||closed)return;
   if(value.chat?.id!==id)throw Error('LANDING_RESPONSE_INVALID');
   acceptChat(value.chat,true);schedule();
  }catch(e){if(token===version&&!closed)notice(errors[e.code]||'Не удалось загрузить чат.');}
  finally{inFlight=false;if(!closed){controls();if($('history-layer').hidden)($('history-toggle').disabled?$('stop'):$('history-toggle')).focus();else $('history-close').focus();}}
 }
 async function deleteChat(button){
  if(button.disabled||!canDelete||inFlight||WORKING.has(chat?.status)||isUnavailable())return;
  const id=button.dataset.deleteChat,token=version,list=$('history-list');
  const rowIndex=Array.from(list.children).indexOf(button.parentElement);
  const retry=deleteRevisions.has(id);
  let removed=false,alreadyAbsent=false;
  deleting=true;inFlight=true;controls();notice('Удаляем чат из истории…');
  try{
   let revision=deleteRevisions.get(id);
   if(!retry){
    const {chat:current}=await api('chats/'+id);
    if(closed||token!==version)return;
    if(current?.id!==id||!Number.isSafeInteger(current.revision)||current.revision<0)throw Error('LANDING_RESPONSE_INVALID');
    if(WORKING.has(current.status)){notice('Сначала останови этот чат.');return;}
    revision=current.revision;
   }
   deleteRevisions.set(id,revision);
   let response;
   try{
    response=await api('chats/'+id+'/delete',{revision});
   }catch(error){
    if(!retry||error.code!=='LANDING_CHAT_NOT_FOUND')throw error;
    alreadyAbsent=true;
   }
   if(closed||token!==version)return;
   if(!alreadyAbsent&&(response?.deleted!==true||response.id!==id))throw Object.assign(Error('LANDING_RESPONSE_INVALID'),{retryable:true});
   if(alreadyAbsent){
    const chats=await history();
    if(closed||token!==version)return;
    if(!chats||chats.some(item=>item.id===id))throw Error('LANDING_RESPONSE_INVALID');
   }
   deleteRevisions.delete(id);
   removed=true;
   if(chat?.id===id)reset(false);
   list.querySelector('[data-open-chat="'+CSS.escape(id)+'"]')?.parentElement.remove();
   $('history-empty').hidden=Boolean(list.childElementCount);
   if(!alreadyAbsent)await history();
   if(!closed)notice(alreadyAbsent?'Чата больше нет в истории. Макет в Figma сохранён.':'Чат удалён из истории. Макет в Figma сохранён.');
  }catch(error){
   if(!error.retryable&&!alreadyAbsent)deleteRevisions.delete(id);
   if(!closed&&(token===version||removed)){
    if(removed)notice('Чат удалён. Обновить список не удалось — открой историю заново.');
    else if(error.code==='LANDING_REVISION_STALE')notice('Чат изменился. Нажми на корзину ещё раз.');
    else notice(errors[error.code]||'Не удалось подтвердить удаление. Повтори попытку.');
   }
  }finally{
   deleting=false;inFlight=false;
   if(!closed){
    controls();
    const focused=document.activeElement;
    if(isVisible()&&(focused===button||focused===document.body)){
     if($('history-layer').hidden)$('history-toggle').focus();
     else if(removed)(list.children[Math.min(rowIndex,list.childElementCount-1)]?.querySelector('[data-open-chat]')||$('history-new')).focus();
     else (list.querySelector('[data-delete-chat="'+CSS.escape(id)+'"]:not(:disabled)')||$('history-close')).focus();
    }
   }
  }
 }
 $('placement').onchange=()=>{placementChosen=true;};
 $('form').onsubmit=async event=>{
  event.preventDefault();if($('submit').disabled)return;const token=version;
  const text=$('input').value.trim();if(!text)return;inFlight=true;controls();startTelemetry(chat?'edit':'create');
  try{if(beforeOperation)await beforeOperation();if(token!==version)return;updateContext(await context());if(token!==version)return;const key=fileKey()||chat?.context.fileKey||fileKeyFromMessage(text);if(!key)throw Object.assign(Error('LANDING_FILE_CONTEXT_UNAVAILABLE'),{code:'LANDING_FILE_CONTEXT_UNAVAILABLE'});if(chat&&(chat.context.fileKey!==key))throw Object.assign(Error('LANDING_CONTEXT_CHANGED'),{code:'LANDING_CONTEXT_CHANGED'});if(!nativeContext.fileKey)linkedContext={fileKey:key,pageId:nativeContext.pageId};if(!chat){activeNewId=activeNewId||uuid();const body={id:activeNewId,pageId:nativeContext.pageId,fileKey:fileKey(),placement:placement()};if(skillRegistry)body.skillId=$('kind').value;const value=await api('chats',body);if(token!==version)return;acceptChat(value.chat);}
   const id=chat.id,body={requestId:uuid(),revision:chat.revision,text};const value=await api('chats/'+id+'/messages',body);if(token!==version){finishTelemetry('cancelled');return;}if(telemetryActivity)telemetryActivity.accepted=true;lastError=null;acceptChat(value.chat);$('input').value='';$('input').style.height='48px';settings(false);schedule();await history();
  }catch(e){finishTelemetry('failed');if(token===version){lastError={code:e.code||e.message};notice(e.code==='APOLLO_COMPATIBILITY_REQUIRED'?e.message:errors[e.code]||'Не удалось связаться с Proxy. Сообщение осталось в поле ввода.');if(chat&&e.code!=='APOLLO_COMPATIBILITY_REQUIRED')await poll();}}
  finally{inFlight=false;controls();}
 };
 async function decideStructure(decision){
  if(!chat||chat.status!=='needs-structure-approval'||$('structure-approve').disabled)return;const token=version,id=chat.id,a=chat.execution.structureApproval;inFlight=true;controls();startTelemetry('edit');if(telemetryActivity)telemetryActivity.accepted=true;
  try{
   if(beforeOperation)await beforeOperation();if(token!==version)return;updateContext(await context());if(token!==version)return;
   if(fileKey()!==chat.context.fileKey)throw Object.assign(Error('LANDING_CONTEXT_CHANGED'),{code:'LANDING_CONTEXT_CHANGED'});
   const value=await api('chats/'+id+'/structure-decision',{requestId:uuid(),revision:chat.revision,approvalId:a.id,structureHash:a.structureHash,decision,text:''});if(token!==version)return;lastError=null;acceptChat(value.chat);schedule();await releaseIfTerminal();if(decision==='revise')$('input').focus();
  }catch(e){finishTelemetry('failed');if(token===version){lastError={code:e.code||e.message,retryable:e.retryable};await poll();if(token!==version)return;const observed=chat?.execution?.structureApproval;if(observed?.id===a.id&&observed.status===(decision==='approve'?'accepted':'rejected')){lastError=null;render();}else notice(errors[e.code]||'Не удалось подтвердить решение. Каркас сохранён.');}}
  finally{inFlight=false;controls();if(decision==='revise'&&!$('input').disabled)$('input').focus();}
 }
 $('structure-approve').onclick=()=>decideStructure('approve');$('structure-revise').onclick=()=>decideStructure('revise');
 $('stop').onclick=async()=>{if(!chat)return;const id=chat.id,token=version;inFlight=true;controls();try{const value=await api('chats/'+id+'/cancel',{});if(token===version)acceptChat(value.chat);}catch{notice('Макет сохранён. Подтвердить остановку в Proxy не удалось.');}finally{inFlight=false;controls();}};
 $('input').oninput=()=>{if(selectedAnswer&&$('input').value!==selectedAnswer.text){selectedAnswer=null;for(const radio of root.querySelectorAll('[data-question-message] input'))radio.checked=false;}$('input').style.height='auto';$('input').style.height=Math.max(48,Math.min(144,$('input').scrollHeight))+'px';controls();};
 $('input').onkeydown=event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&event.keyCode!==229){event.preventDefault();$('form').requestSubmit();}};
 $('export').onclick=event=>{event.preventDefault();if(!chat)return;const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(chat,null,2)],{type:'application/json'}));a.href=url;a.download='apollo-landing-'+chat.id+'-r'+chat.revision+'.json';a.click();URL.revokeObjectURL(url);};
 $('load-legacy').onclick=async()=>{try{const saved=await legacy.load();$('legacy').replaceChildren(...(saved?.conversation.messages||[]).map(m=>message(m.role,m.text)));if(!saved)$('legacy').textContent='Сохранённой истории прежней генерации нет.';}catch{$('legacy').textContent='Не удалось прочитать прежнюю историю. Она не удалена.';}};
 function refresh(){controls();if(!isVisible()){historyOpen(false,false);if(!available)initialized=false;}if(!initialized&&isVisible()){initialized=true;notice('Подключаем генерацию…');void(async()=>{try{updateContext(await context());const info=await api('status');canDelete=info.chatDeletion===true;updateSkills(info);available=info.available===true&&info.flow===FLOW&&['new-section','section'].every(mode=>info.placementModes?.includes(mode));notice(available?'':info.available===true?errors.LANDING_PROXY_UPDATE_REQUIRED:errors[info.code]||'Для генерации обновите Proxy и пакет данных.');await history();}catch(e){notice(e.code==='LANDING_PLUGIN_RELOAD_REQUIRED'?'Переоткройте Apollo: интерфейс и native-код имеют разные версии.':'Нет связи с Proxy. Запустите его и откройте раздел снова.');}finally{controls();}})();}}
 refresh();
 return {refresh,busy:()=>busy,accept(m){if(legacy.accept(m))return true;if(m?.type!=='landing-canvas-result')return false;const ticket=tickets.get(m.requestId);if(!ticket)return true;tickets.delete(m.requestId);clearTimeout(ticket.t);if(m.operation!==ticket.operation||m.error)ticket.reject(Object.assign(Error(m.error?.code||'LANDING_RESPONSE_INVALID'),{code:m.error?.code||'LANDING_RESPONSE_INVALID',diagnostic:m.error||null}));else ticket.resolve(m.value);return true;},close(){closed=true;historyOpen(false,false);kindPicker.destroy();document.removeEventListener('pointerdown',outside);root.removeEventListener('keydown',escape);clearTimeout(timer);for(const t of tickets.values()){clearTimeout(t.t);t.reject(Error('LANDING_CLOSED'));}tickets.clear();}};
}
module.exports={mountLanding};
