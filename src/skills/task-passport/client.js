const { createOpaqueId } = require('../../design-check/opaque-id');
const { WIRE_V2, WIRE_V3, WIRE_V4, originalWire, MAX_BRIEF, ORIGINAL_TEXT_LIMIT, originalText, EMPTY_BRIEF,
  briefInput, freeBriefError, originalPassportView, resultValid, passportCsv } = require('./protocol');
const {originalProfile,sameOriginalProfile}=require('../shared/editorial-profile');
const {readEditorialRunDetails,newEditorialAttempt,downloadEditorialDiagnostics,updateEditorialAttempt} = require('../shared/editorial-diagnostics');
const RUN_KEY = 'X-Apollo-Task-Passport-Key';
const MESSAGES = {
  OPENROUTER_DISABLED:'Включите OpenRouter в настройках Apollo Proxy.',
  OPENROUTER_PROXY_REQUIRED:'Запустите Proxy через ApolloProxyControl.',
  OPENROUTER_APPROVAL_REQUIRED:'Отправка в OpenRouter не подтверждена. Можно повторить сборку.',
  OPENROUTER_KEY_REQUIRED:'Подключите API-ключ OpenRouter в настройках Proxy.',
  OPENROUTER_KEY_REJECTED:'OpenRouter отклонил ключ. Проверьте подключение в Proxy.',
  OPENROUTER_CREDITS_REQUIRED:'Проверьте баланс или лимит ключа OpenRouter.',
  OPENROUTER_RATE_LIMIT:'OpenRouter ограничил число запросов. Повторите позже.',
  OPENROUTER_TIMEOUT:'OpenRouter не ответил вовремя. Повторите сборку.',
  OPENROUTER_UNAVAILABLE:'OpenRouter сейчас недоступен. Повторите позже.',
  CODEX_MAX_RUNTIME_EXCEEDED:'Codex не успел собрать паспорт за отведённое время. Повторите сборку.',
  CODEX_IDLE_TIMEOUT:'Codex перестал отвечать во время сборки паспорта. Повторите сборку.',
  CLAUDE_MAX_RUNTIME_EXCEEDED:'Claude не успел собрать паспорт за отведённое время. Повторите сборку.',
  CLAUDE_IDLE_TIMEOUT:'Claude перестал отвечать во время сборки паспорта. Повторите сборку.',
  TASK_PASSPORT_TIMEOUT:'Истекло время ожидания паспорта. Повторите сборку.',
  TASK_PASSPORT_BUSY:'Дождитесь завершения другой операции Apollo.',
  TASK_PASSPORT_SELECTION_REQUIRED:'Выделите секцию, группу или экраны в Figma.',
  TASK_PASSPORT_FLOW_NOT_FOUND:'Не нашёл флоу. Выделите секцию или экраны либо добавьте ссылку на область.',
  TASK_PASSPORT_SCOPE_AMBIGUOUS:'Нашёл несколько секций «На проверку». Выделите нужную или добавьте ссылку.',
  TASK_PASSPORT_SCOPE_UNREADABLE:'Не удалось проверить все страницы файла. Выделите секцию или нужные экраны.',
  TASK_PASSPORT_LINK_FILE_UNVERIFIED:'Figma не передала ключ открытого файла. Выделите нужную область в Figma.',
  TASK_PASSPORT_LINK_OTHER_FILE:'Ссылка ведёт в другой файл. Откройте его в Figma и выделите нужную область.',
  TASK_PASSPORT_LINK_UNAVAILABLE:'Область по ссылке недоступна в открытом файле Figma.',
  TASK_PASSPORT_BRIEF_REQUIRED:'Опишите, что меняется, зачем или откуда начинается флоу.',
  TASK_PASSPORT_CAPTURE_LIMIT:'В выделении слишком много данных. Выберите часть флоу.',
  TASK_PASSPORT_AREA_INVALID:'Не удалось прочитать размеры флоу. Проверьте выделение.',
  TASK_PASSPORT_INPUT_INVALID:'Proxy отклонил данные флоу. Скачайте диагностику запуска.',
  TASK_PASSPORT_RESPONSE_INVALID:'Не удалось обработать ответ при сборке паспорта. Попробуйте ещё раз.',
  TASK_PASSPORT_RUN_UNAVAILABLE:'Результат запуска больше недоступен. Соберите паспорт заново.',
  TASK_PASSPORT_STALE:'Исходный флоу изменился. Соберите паспорт заново.',
  TASK_PASSPORT_TARGET_UNAVAILABLE:'Не удалось показать область на холсте. Возможно, она удалена.',
  TASK_PASSPORT_FRAME_CONFLICT:'Для этого флоу уже есть паспорт, который Apollo не может обновить. Скачайте CSV.',
  TASK_PASSPORT_WRITE_FAILED:'Не удалось записать паспорт в Figma. Можно скачать CSV.',
  TASK_PASSPORT_INCOMPATIBLE:'Обновите Apollo Proxy до версии с поддержкой «Паспорта задачи» v2.',
};
const problem = code => Object.assign(Error(MESSAGES[code] || 'Не удалось связаться с Proxy. Проверьте подключение.'),{code});
// The Proxy can wait 5 minutes for approval and another 10 for the model.
const RUN_WAIT_MS = 16 * 60_000;
const busyPhase = phase => ['connecting','reading','awaiting_approval','analyzing','saving'].includes(phase);
const pngPrefix='data:image/png;base64,';

function briefAndLink(value) {
  const pattern=/https:\/\/(?:www\.)?figma\.com\/(?:design|file)\/[^\s<>()]+/giu;
  for (const [url] of value.matchAll(pattern)) {
    const link=new URL(url);
    const fileKey=link.pathname.split('/')[2];
    const nodeId=link.searchParams.get('node-id')?.replace('-',':');
    if (/^[a-zA-Z0-9]+$/.test(fileKey) && /^\d+:\d+$/.test(nodeId || ''))
      return {brief:value.replace(url,'').trim(),link:{fileKey,nodeId}};
  }
  return {brief:value.trim(),link:null};
}

function shownFlowEdges(flow,links,wire) {
  const edges=links.map(link=>Object.assign({},link,{via:flow.edges[link.edgeIndex]?.via}));
  if (wire===WIRE_V4) {
    const shown=new Set(links.map(link=>link.edgeIndex));
    flow.edges.forEach((edge,edgeIndex)=>{
      if (!shown.has(edgeIndex) && ['confirmed','hypothesis','unknown'].includes(edge.status)) {
        edges.push({...edge,edgeIndex,confidence:'unknown'});
      }
    });
  }
  return edges;
}

function captureMetrics(input,body) {
  const encoder=new TextEncoder();
  const capture=input.capture??input.snapshot;
  const metrics={screenCount:capture.screens.length,
    captureBytes:encoder.encode(JSON.stringify(capture)).byteLength,
    bodyBytes:encoder.encode(body).byteLength};
  if (!Array.isArray(input.images)) return metrics;
  metrics.imagesAvailable=0;
  metrics.imageBytes=0;
  metrics.maxImageBytes=0;
  for (const image of input.images) {
    if (image?.status!=='available' || typeof image.image!=='string' || !image.image.startsWith(pngPrefix)) continue;
    const encodedLength=image.image.length-pngPrefix.length;
    if (!encodedLength || encodedLength%4) continue;
    const padding=image.image.endsWith('==') ? 2 : image.image.endsWith('=') ? 1 : 0;
    const bytes=encodedLength/4*3-padding;
    metrics.imagesAvailable++;
    metrics.imageBytes+=bytes;
    metrics.maxImageBytes=Math.max(metrics.maxImageBytes,bytes);
  }
  metrics.imagesUnavailable=input.images.length-metrics.imagesAvailable;
  return metrics;
}

function createTaskPassportClient({send, endpoint, request = fetch, beforeOperation, isBusy = () => false, onChange = () => {}, telemetry = null}) {
  let selectionKey = '', selectedScope = null, active = null, capture = null, latest = null, formCheck=0;
  let state = {phase:'idle',brief:EMPTY_BRIEF,scope:'',validSelection:false,available:true,error:'',invalidBriefFields:[],result:null,
    screenNames:{},stale:false,saved:false,flowName:'',hasDiagnostic:false,briefText:'',freeBrief:false,formStatus:'checking',scopePages:[]};
  const listeners = new Set(), pending = new Map();
  const busy = () => busyPhase(state.phase);
  function set(patch) {
    state = Object.assign({},state,patch);
    for (const listener of listeners) listener();
    onChange();
  }
  function takeNative(requestId) {
    const waiter = pending.get(requestId);
    pending.delete(requestId);
    clearTimeout(waiter?.timer);
    return waiter;
  }
  function native(operation, payload, schemaVersion= WIRE_V2, requestId=createOpaqueId()) {
    return new Promise((resolve,reject) => {
      const timer = operation === 'capture' ? undefined : setTimeout(() => {
        takeNative(requestId)?.reject(Error(operation === 'save' ?
          'Figma не подтвердила запись. Проверьте фрейм на канве или скачайте CSV.' : 'Figma не ответила. Повторите сборку.'));
      },30000);
      pending.set(requestId,{resolve,reject,timer});
      try { send({type:'task-passport-request',schemaVersion,requestId,operation,payload}); }
      catch (error) { takeNative(requestId)?.reject(error); }
    });
  }
  async function proxy(path, init, onResponse) {
    const response = await (telemetry?telemetry.request(active?.telemetry,endpoint+path,init):request(endpoint+path,init));
    onResponse?.(response.status);
    const body = await response.json().catch(() => null);
    if (!response.ok) throw problem(response.status === 404 && path === '/runs' ? 'TASK_PASSPORT_INCOMPATIBLE' : body?.error);
    return body;
  }
  function adopt(operation,run) {
    if (latest !== operation.diagnostic || run?.id !== operation.id) return;
    Object.assign(operation.diagnostic,readEditorialRunDetails(run,'task-passport'));
  }
  function watch(phase,status='running',error) {
    if (latest) updateEditorialAttempt(latest,phase,status,error,MESSAGES);
  }
  function startTransportPhase(operation,phase) {
    watch(phase);
    operation.endTransportPhase=operation.diagnostic.trace.startPhase(phase);
  }
  function finishTransportPhase(operation,outcome) {
    operation.endTransportPhase?.(outcome);
    operation.endTransportPhase=null;
  }
  async function cancelRemote(operation) {
    if (!operation.id || operation.cancelling) return;
    operation.cancelling = true;
    await proxy('/runs/'+operation.id+'/cancel',{method:'POST',headers:operation.headers,
      signal:AbortSignal.timeout(8000),keepalive:true}).then(run=>adopt(operation,run)).catch(() => {});
  }
  function cancel() {
    const operation = active;
    if (!operation) return;
    active = null;
    try{operation.telemetry?.finish('cancelled');}catch(_){}
    operation.controller.abort();
    if (operation.nativeId) {
      takeNative(operation.nativeId)?.reject(Error('Отменено'));
      send({type:'task-passport-request',schemaVersion:operation.wire,requestId:createOpaqueId(),
        operation:'cancel',payload:{captureId:operation.nativeId}});
    }
    void cancelRemote(operation);
    finishTransportPhase(operation,'cancelled');
    watch(operation.diagnostic.phase,'cancelled');
    set({phase:'idle',error:'Сборка остановлена.'});
  }
  function ensureLive(operation) {
    if (active !== operation) throw Error('Отменено');
  }
  function checkRun(run,profile) {
    if ((profile ? !sameOriginalProfile(profile,run) : run?.schemaVersion!==WIRE_V2) || typeof run.id !== 'string' ||
        !/^run_[a-f0-9-]{36}$/.test(run.id)) throw problem('TASK_PASSPORT_INCOMPATIBLE');
  }
  async function supportedProfile(capabilities) {
    const modern=originalProfile(capabilities,WIRE_V4), legacy=originalProfile(capabilities,WIRE_V3);
    if (!modern && !legacy) return null;
    const local=await native('capabilities',null);
    if (modern && local?.passportV07Revision===modern.originalRevision) return modern;
    return legacy && local?.originalsRevision===legacy.originalRevision ? legacy : null;
  }

  async function negotiateProfile(response,capabilities) {
    if (!response.ok) throw problem(response.status===404 ? 'TASK_PASSPORT_INCOMPATIBLE' : capabilities?.error);
    const profile=await supportedProfile(capabilities);
    const wire=profile?.schemaVersion ?? WIRE_V2;
    if (!Array.isArray(capabilities?.schemaVersions) || !capabilities.schemaVersions.includes(wire))
      throw problem('TASK_PASSPORT_INCOMPATIBLE');
    return profile;
  }

  return {
    busy:() => state.phase === 'saving', getState:() => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async checkForm() {
      if (busy()) return;
      const check=++formCheck;
      set({formStatus:'checking',error:state.formStatus==='failed' ? '' : state.error});
      try {
        const response=await request(endpoint+'/status',{cache:'no-store',signal:AbortSignal.timeout(8000)});
        const capabilities=await response.json().catch(() => null);
        if (check!==formCheck || busy()) return;
        const profile=await negotiateProfile(response,capabilities);
        if (check!==formCheck || busy()) return;
        const freeBrief=profile?.schemaVersion===WIRE_V4;
        const form={formStatus:'ready',freeBrief};
        if (freeBrief!==state.freeBrief) Object.assign(form,{invalidBriefFields:[],error:'',
          briefText:state.briefText || Object.values(state.brief).filter(Boolean).join('\n')});
        set(form);
      } catch (error) {
        if (check!==formCheck || busy()) return;
        const message=['TypeError','TimeoutError','AbortError'].includes(error?.name) ? problem().message : error?.message;
        set({formStatus:'failed',error:message || problem().message});
      }
    },
    refresh() {
      const available = !isBusy();
      if (available !== state.available) set({available});
    },
    selection(message) {
      const key = message.pageId+':'+message.id;
      if (key === selectionKey) return;
      selectionKey = key;
      selectedScope = message.valid && Array.isArray(message.rootIds) && message.rootIds.length ?
        {pageId:message.pageId,rootIds:message.rootIds} : null;
      set({scope:message.name || '',validSelection:message.valid === true});
    },
    editField(field,value) {
      if (busy() || !Object.hasOwn(EMPTY_BRIEF,field) || typeof value !== 'string') return;
      set({brief:{...state.brief,[field]:value},invalidBriefFields:[],error:''});
    },
    editText(briefText) {
      if (!busy() && typeof briefText==='string') set({briefText,error:''});
    },
    editBrief() {
      if (!busy()) set({phase:'idle',result:null,error:'',invalidBriefFields:[],stale:false,saved:false});
    },
    clearBrief() {
      if (!busy() && state.result?.status !== 'draft') set({phase:'idle',brief:EMPTY_BRIEF,briefText:'',result:null,error:'',invalidBriefFields:[]});
    },
    accept(message) {
      if (message?.type !== 'task-passport-reply') return false;
      const waiter = takeNative(message.requestId);
      if (!waiter) return true;
      if (message.error) waiter.reject(problem(message.error));
      else waiter.resolve(message.result);
      return true;
    },
    async start() {
      if (busy() || !state.freeBrief && !state.validSelection) return;
      const fields=state.brief;
      const freeBrief=state.freeBrief;
      const {brief,link,error,invalidBriefFields}=freeBrief ? briefAndLink(state.briefText) : briefInput(fields,ORIGINAL_TEXT_LIMIT);
      if (error) { set({error,invalidBriefFields}); return; }
      const freeError=freeBrief ? freeBriefError(brief) : '';
      if (freeError) {
        set({error:freeError});
        return;
      }
      const operation = {controller:new AbortController(),scope:selectedScope,id:null,headers:null,
        diagnostic:newEditorialAttempt(createOpaqueId(),'connecting')};
      latest = operation.diagnostic;
      active = operation;
      let outcome='failed',screens=null;
      set({phase:'connecting',error:'',result:null,stale:false,saved:false,hasDiagnostic:true,originalFlow:null,
        flowName:state.scope,invalidBriefFields:[],scopePages:[]});
      try {
        await beforeOperation?.();
        ensureLive(operation);
        const status = await request(endpoint+'/status',{cache:'no-store',
          signal:AbortSignal.any([operation.controller.signal,AbortSignal.timeout(8000)])});
        const capabilities = await status.json().catch(() => null);
        ensureLive(operation);
        const profile=await negotiateProfile(status,capabilities);
        ensureLive(operation);
        const modern=profile?.schemaVersion===WIRE_V4;
        if (freeBrief!==modern) {
          set({phase:'idle',formStatus:'ready',freeBrief:modern,error:'Версия навыка изменилась. Проверьте бриф и повторите сборку.',
            briefText:state.briefText || Object.values(fields).filter(Boolean).join('\n')});
          watch('connecting','stopped');
          return;
        }
        const wire=profile?.schemaVersion ?? WIRE_V2;
        operation.wire=wire;
        if (!profile && brief.length>MAX_BRIEF) {
          const {error,invalidBriefFields}=briefInput(fields);
          watch('connecting','stopped');
          set({phase:'idle',error,invalidBriefFields});
          return;
        }
        if (profile && !originalText(brief)) {
          watch('connecting','stopped');
          set({phase:'idle',error:'Уберите из брифа недопустимые символы.'});
          return;
        }
        try{operation.telemetry=telemetry?.begin('task-passport','create');}catch(_){}
        const transport={wire,profile:profile?.skillVersion??null};
        operation.diagnostic.transport=transport;
        operation.nativeId=createOpaqueId();
        startTransportPhase(operation,'native-capture');set({phase:'reading',formStatus:'ready'});
        ensureLive(operation);
        const target=operation.scope ? {scope:operation.scope} : null;
        const read=await native('capture',modern ? {...target,originalRevision:profile.originalRevision,link} : target,wire,operation.nativeId);
        ensureLive(operation);
        if (modern && read?.scopeIssue && Object.hasOwn(MESSAGES,read.scopeIssue)) {
          finishTransportPhase(operation,'failed');
          watch('reading','stopped',read.scopeIssue);
          set({phase:'idle',error:MESSAGES[read.scopeIssue],scopePages:read.scopePages || []});
          return;
        }
        if (!read?.captureId || (profile ? !Array.isArray(read.flow?.screens) : !read.snapshot?.screens?.length))
          throw problem('TASK_PASSPORT_AREA_INVALID');
        finishTransportPhase(operation,'completed');
        screens=read.snapshot.screens.length;
        const bytes = new Uint8Array(32);
        globalThis.crypto.getRandomValues(bytes);
        operation.headers = {'Content-Type':'application/json',[RUN_KEY]:Array.from(bytes,b => b.toString(16).padStart(2,'0')).join('')};
        const input=profile ? {schemaVersion:wire,brief,originalRevision:profile.originalRevision,
          collectorSha256:profile.collectorSha256,capture:read.flow,images:read.screenshots} :
          {schemaVersion:wire,brief,snapshot:read.snapshot};
        startTransportPhase(operation,'proxy-submit');
        const body=JSON.stringify(input);
        Object.assign(transport,captureMetrics(input,body));
        let run = await proxy('/runs',{method:'POST',headers:operation.headers,
          body,signal:AbortSignal.timeout(15000)},status=>{
          if (active===operation && Number.isInteger(status) && status>=100 && status<=599) transport.httpStatus=status;
        });
        checkRun(run,profile);
        finishTransportPhase(operation,run.status==='failed' ? 'failed' : 'completed');
        operation.id = run.id;
        adopt(operation,run);
        ensureLive(operation);
        const deadline = Date.now()+RUN_WAIT_MS;
        while (['awaiting_approval','analyzing'].includes(run.status)) {
          if (state.phase !== run.status) {watch(run.status);set({phase:run.status});}
          if (Date.now() >= deadline) throw problem('TASK_PASSPORT_TIMEOUT');
          await new Promise(resolve => setTimeout(resolve,500));
          ensureLive(operation);
          run = await proxy('/runs/'+operation.id,{headers:operation.headers,
            signal:AbortSignal.any([operation.controller.signal,AbortSignal.timeout(12000)])});
          checkRun(run,profile);
          if (run.id !== operation.id) throw problem('TASK_PASSPORT_INCOMPATIBLE');
          ensureLive(operation);
          adopt(operation,run);
        }
        if (run.status === 'cancelled') {watch(operation.diagnostic.phase,'cancelled');set({phase:'idle',error:'Сборка остановлена.'});return;}
        if (run.status !== 'completed') throw problem(run.error);
        const result=profile ? originalPassportView(run.result,read.flow,wire) :
          resultValid(run.result,WIRE_V2,read.snapshot,brief) ? run.result : null;
        if (!result) throw problem('TASK_PASSPORT_RESPONSE_INVALID');
        capture = {captureId:read.captureId,wire,passport:profile ? run.result.passport : null,
          csv:profile ? run.result.csv : null,telemetryOperationId:operation.telemetry?.id||null};
        const originalFlow=profile && result.status==='draft' ? {
          screens:read.flow.screens.map(({id,name})=>({id,name})),
          edges:shownFlowEdges(read.flow,run.result.links,wire),
          screensWithoutOutgoing:read.flow.screensWithoutOutgoing,
          screenshotLimitations:read.screenshots.filter(image=>image.status!=='available').map(({screenId,reason})=>({screenId,reason})),
        } : null;
        watch(result.status,result.status==='draft'?'completed':'stopped');
        set({phase:result.status,result,skillVersion:run.skillVersion,flowName:read.snapshot.name,originalFlow,
          screenNames:Object.fromEntries(read.snapshot.screens.map(screen => [screen.id,screen.name]))});operation.skillVersion=run.skillVersion;outcome='completed';
      } catch (error) {
        void cancelRemote(operation);
        if (active === operation) {
          finishTransportPhase(operation,'failed');
          watch(operation.diagnostic.phase,'failed',error.code);
          set({phase:'idle',formStatus:operation.diagnostic.phase==='connecting' && error.code==='TASK_PASSPORT_INCOMPATIBLE' ?
            'failed' : state.formStatus,error:error instanceof TypeError ? problem().message : error.message});
        }
      } finally {
        try{operation.telemetry?.finish(active!==operation?'cancelled':outcome,{screens,output_stage:outcome==='completed'?state.result?.status||null:null},[],operation.skillVersion);}catch(_){}
        if (active === operation) active = null;
      }
    },
    cancel,
    async save() {
      if (busy() || isBusy() || state.stale || state.saved || state.result?.status !== 'draft' || !capture) return;
      watch('saving');set({phase:'saving',error:''});
      let tracked=null;try{tracked=telemetry?.begin('task-passport','apply',{parentId:capture.telemetryOperationId});}catch(_){}
      try {
        const result=originalWire(capture.wire) ? {status:'draft',passport:capture.passport} : state.result;
        const saved = await native('save',{captureId:capture.captureId,result},capture.wire);
        if (typeof saved?.frameId !== 'string') throw problem('TASK_PASSPORT_WRITE_FAILED');
        watch('saving','completed');set({phase:'draft',saved:true});try{tracked?.finish('completed',{applied:1,output_stage:'figma-frame'});}catch(_){}
      } catch (error) { watch('saving','failed',error.code);try{tracked?.finish('failed');}catch(_){}set({phase:'draft',error:error.message,stale:state.stale || error.code === 'TASK_PASSPORT_STALE'}); }
    },
    async focus(target) {
      if (!capture) return;
      try { await native('focus',{captureId:capture.captureId,target},capture.wire); }
      catch (error) { set({error:error.message}); }
    },
    downloadDiagnostic() {
      if (latest) downloadEditorialDiagnostics('task-passport',latest);
    },
    download() {
      const csv=originalWire(capture?.wire) ? capture.csv : passportCsv(state.result,state.skillVersion);
      const url = URL.createObjectURL(new Blob([csv.startsWith('\ufeff') ? csv : '\ufeff'+csv],{type:'text/csv;charset=utf-8'}));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'passport-zadachi.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url),1000);
    },
  };
}

module.exports = { createTaskPassportClient };
