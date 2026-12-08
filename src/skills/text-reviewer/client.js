const {createOpaqueId} = require('../../design-check/opaque-id');
const {WIRE,WIRE_V2,WIRE_V3,WIRE_V4,ORIGINAL_NATIVE_TIMEOUT,resultValid,reviewCsv,scopeValid,uxWriterEvidence,stopped,
  clarificationFields,clarificationText} = require('./protocol');
const {ORIGINALS_REVISION,REVIEWER_CURRENT_REVISION,originalProfile,sameOriginalProfile}=require('../shared/editorial-profile');
const {readEditorialRunDetails,readReviewerInputFailure,newEditorialAttempt,downloadEditorialDiagnostics,updateEditorialAttempt} = require('../shared/editorial-diagnostics');
const {VERSION:NATIVE_READ,HEADER:NATIVE_READ_HEADER,nativeReadRequest,nativeReadResponse}=require('../shared/editorial-native-read');
const KEY = 'X-Apollo-Text-Reviewer-Key';
const VISUAL_BODY = 'application/vnd.apollo.text-reviewer.v4+json';
const progress = {
  connecting:'Проверяем поддержку редакторского ревью в Proxy…',
  'saving-passport':'Сохраняем уточнения в паспорте задачи…',
  reading:'Готовим скриншоты и паспорт задачи…', uploading:'Передаём макет в Apollo Proxy…',
  awaiting_approval:'Подтвердите отправку данных в Apollo Proxy.',
  analyzing:'Проверяем тексты и сценарий…', saving:'Сохраняем ревью в Figma…',
};
const messages = {
  TEXT_REVIEWER_CLARIFICATION_INVALID:'Уточните запрошенные поля паспорта и попробуйте снова.',
  TEXT_REVIEWER_PASSPORT_WRITE_FAILED:'Не удалось сохранить уточнения. Проверьте, можно ли редактировать паспорт в Figma.',
  OPENROUTER_DISABLED:'Включите OpenRouter в Apollo Proxy.',
  OPENROUTER_PROXY_REQUIRED:'Запустите Proxy через миниапп Apollo Proxy.',
  OPENROUTER_APPROVAL_REQUIRED:'Отправка в OpenRouter не подтверждена.',
  OPENROUTER_KEY_REQUIRED:'Подключите API-ключ OpenRouter в настройках Proxy.',
  OPENROUTER_KEY_REJECTED:'OpenRouter отклонил ключ. Проверьте подключение в Proxy.',
  OPENROUTER_CREDITS_REQUIRED:'Проверьте баланс или лимит ключа OpenRouter.',
  OPENROUTER_RATE_LIMIT:'OpenRouter ограничил число запросов. Повторите позже.',
  OPENROUTER_TIMEOUT:'OpenRouter не ответил вовремя. Повторите ревью.',
  OPENROUTER_REQUEST_TOO_LARGE:'OpenRouter отклонил запрос из-за объёма данных.',
  OPENROUTER_RESPONSE_TOO_LARGE:'Ответ OpenRouter превысил возможности считывания.',
  OPENROUTER_UNAVAILABLE:'OpenRouter недоступен. Повторите позже.',
  CODEX_MAX_RUNTIME_EXCEEDED:'Истекло время выполнения ревью через Codex.',
  CODEX_IDLE_TIMEOUT:'Истекло время ожидания ответа Codex.',
  CLAUDE_MAX_RUNTIME_EXCEEDED:'Истекло время выполнения ревью через Claude.',
  CLAUDE_IDLE_TIMEOUT:'Истекло время ожидания ответа Claude.',
  TEXT_REVIEWER_APPROVAL_INCOMPATIBLE:'Обновите миниапп Apollo Proxy до версии с редакторским ревью.',
  TEXT_REVIEWER_DATA_REQUIRED:'В Proxy нужен пакет данных с редакторским ревью.',
  TEXT_REVIEWER_DATA_CHANGED:'Данные Proxy изменились. Запустите ревью заново.',
  TEXT_REVIEWER_CAPTURE_LIMIT:'В выделении слишком много данных для одного ревью. Выберите меньшую часть флоу.',
  TEXT_REVIEWER_IMAGE_LIMIT:'Скриншоты слишком большие. Уменьшите выделение.',
  TEXT_REVIEWER_CAPTURE_FAILED:'Не удалось прочитать выделение или получить скриншоты.',
  TEXT_REVIEWER_SELECTION_REQUIRED:'Выделите секцию, группу или экраны вместе с паспортом задачи.',
  TEXT_REVIEWER_AREA_INVALID:'Не удалось прочитать размеры экранов. Проверьте выделение.',
  TEXT_REVIEWER_INPUT_INVALID:'Apollo Proxy не принял данные ревью. Код проверки есть в JSON-диагностике.',
  TEXT_REVIEWER_RESPONSE_INVALID:'Не удалось прочитать ответ модели. Повторите ревью.',
  TEXT_REVIEWER_RUN_UNAVAILABLE:'Результат запуска больше недоступен. Запустите ревью заново.',
  TEXT_REVIEWER_HISTORY_CONFLICT:'Найдена конфликтующая или повреждённая история ревью этого флоу.',
  TEXT_REVIEWER_HISTORY_LIMIT:'Слишком много открытых рекомендаций для истории ревью.',
  TEXT_REVIEWER_STALE:'Макет, паспорт или история изменились. Запустите ревью заново.',
  EDITORIAL_NATIVE_READ_STALE:'Макет или паспорт изменился во время чтения текстов. Запустите ревью заново.',
  EDITORIAL_NATIVE_READ_INVALID:'Proxy отклонил данные дополнительного чтения текстов. Запустите ревью заново.',
  TEXT_REVIEWER_WRITE_FAILED:'Не удалось сохранить ревью в Figma. Можно скачать CSV.',
  TEXT_REVIEWER_BUSY:'Дождитесь завершения другой операции Apollo.',
  TEXT_REVIEWER_INCOMPATIBLE:'Обновите Apollo Proxy до версии с поддержкой редакторского ревью v2.',
};
const problem = code => Object.assign(Error(messages[code] || 'Не удалось связаться с Apollo Proxy.'),{code});
function originalUxWriterStatus(evidence) {
  if (evidence?.freshness!=='current') return 'unknown';
  if (evidence.coverage==='partial') return 'partial';
  if (evidence.outcome==='passed') return 'passed';
  return evidence.outcome==='corrections_required' ? 'issues' : 'unknown';
}

function createTextReviewerClient({send,endpoint,request = fetch,beforeOperation,telemetry,platform = () => 'ab',readUxWriter = () => null,isBusy = () => false,onChange = () => {}}) {
  let state = {phase:'idle',context:null,checking:false,result:null,error:'',stale:false,saved:false,passportSaved:false,available:true,pinned:false,inputChanged:false,hasDiagnostic:false};
  let active = null, captureId = null, selection = '', pinnedSelection = '', shown = false, check = 0, latest = null;
  let negotiated=null, resultWire=WIRE_V2, originalCsv=null;
  const pending = new Map(), listeners = new Set();
  function set(patch) {
    state = Object.assign({},state,patch);
    for (const listener of listeners) listener();
    onChange();
  }
  function native(operation,payload,requestId=createOpaqueId(),schemaVersion=WIRE_V2) {
    return new Promise((resolve,reject) => {
    const shouldBound=(operation==='inspect' || operation==='focus' || [WIRE_V3,WIRE_V4].includes(schemaVersion)) &&
      !(schemaVersion===WIRE_V4 && ['capture','read-texts','save'].includes(operation));
      const timer = shouldBound ? setTimeout(() => {
        pending.delete(requestId);
        if (operation==='capture') send({type:'text-reviewer-request',schemaVersion,requestId,operation:'cancel',payload:null});
        reject(problem('TEXT_REVIEWER_CAPTURE_FAILED'));
      },['inspect','choose-passport','accept-original'].includes(operation) ? 10000 : ORIGINAL_NATIVE_TIMEOUT) : null;
      pending.set(requestId,{resolve,reject,timer});
      send({type:'text-reviewer-request',schemaVersion,requestId,operation,payload});
    });
  }
  async function proxy(path,init,profile=null) {
    const response = await request(endpoint+path,init);
    const json = await response.json().catch(() => null);
    if (!response.ok) {
      const error=problem(response.status === 404 && (path === '/status' || path === '/runs') ? 'TEXT_REVIEWER_INCOMPATIBLE' : json?.error);
      if (path==='/runs' || json?.reason && init?.method==='POST')
        error.inputFailure=readReviewerInputFailure(json?.reason,response.status);
      throw error;
    }
    if (path === '/status') {
      if (json?.schemaVersion !== WIRE || !Array.isArray(json.schemaVersions) ||
          !json.schemaVersions.includes(WIRE_V2) || typeof json.available !== 'boolean') throw problem('TEXT_REVIEWER_INCOMPATIBLE');
    } else if (profile ? !sameOriginalProfile(profile,json) : json?.schemaVersion!==WIRE_V2) {
      throw problem('TEXT_REVIEWER_INCOMPATIBLE');
    }
    return json;
  }
  const saving = () => state.phase === 'saving' || state.phase === 'saving-passport';
  async function inspect(reset=false) {
    if (!shown || active || saving() || state.pinned && !reset) return;
    const version = ++check;
    if (reset) {pinnedSelection='';captureId=null;}
    set({checking:true,context:null,error:'',pinned:false,inputChanged:false,
      stale:reset && !!(state.result || state.originalResult || state.originalStop) || state.stale,passportSaved:false,clarifyOriginal:false});
    try {
      const currentPlatform=platform();
      let context=await native('inspect',{platform:currentPlatform,probeOriginal:true});
      if (version!==check) return;
      negotiated=null;
      const canUseVisual=context.reviewerCurrentRevision===REVIEWER_CURRENT_REVISION;
      const canUseOriginal=context.originalsRevision===ORIGINALS_REVISION;
      if (canUseVisual || canUseOriginal) {
        const status=await proxy('/status',{cache:'no-store',signal:AbortSignal.timeout(8000)}).catch(()=>null);
        if (version!==check) return;
        const profile=(canUseVisual && originalProfile(status,WIRE_V4)) || (canUseOriginal && originalProfile(status,WIRE_V3));
        if (profile) {
          context=await native('inspect',{platform:currentPlatform,scopeId:context.scopeId},undefined,profile.schemaVersion);
          if (version!==check) return;
          negotiated=profile;
          context=Object.assign({},context,{originals:true,platform:currentPlatform});
        }
      }
      if (context.status==='capabilities') context=await native('inspect',{platform:currentPlatform,scopeId:context.scopeId});
      if (version === check) set({context,checking:false});
    } catch (error) { if (version === check) set({checking:false,context:{status:'error'},error:error.message}); }
  }
  function adopt(op,run) {
    if (latest !== op.diagnostic || run?.id !== op.id) return;
    Object.assign(op.diagnostic,readEditorialRunDetails(run,'text-reviewer'));
  }
  function watch(phase,status='running',error) {
    if (latest) updateEditorialAttempt(latest,phase,status,error,messages);
  }
  function cancelRemote(op) {
    if (!op.id || op.remoteCancelled) return;
    op.remoteCancelled = true;
    void proxy('/runs/'+op.id+'/cancel',{method:'POST',headers:op.headers,keepalive:true},op.profile).then(run=>adopt(op,run)).catch(() => {});
  }
  function cancel() {
    if (!active) return;
    const op = active;
    active = null;
    op.telemetry?.finish('cancelled');
    op.controller.abort(); cancelRemote(op);
    for (const requestId of [op.nativeId,op.nativeReadId]) {
      const waiter = pending.get(requestId);
      if (waiter) { clearTimeout(waiter.timer); pending.delete(requestId); waiter.reject(problem('TEXT_REVIEWER_STALE')); }
    }
    if (op.nativeId) {
      send({type:'text-reviewer-request',schemaVersion:op.wire,requestId:op.nativeId,operation:'cancel',payload:null});
    }
    watch(state.phase,'cancelled');
    set({phase:'idle',error:'Ревью остановлено.'});
  }
  const ensureLive = op => { if (active !== op) throw problem('TEXT_REVIEWER_STALE'); };
  const checkRun = run => {
    if (!/^run_[a-f0-9-]{36}$/.test(run?.id || '') || !['awaiting_approval','analyzing','completed','failed','cancelled'].includes(run.status))
      throw problem('TEXT_REVIEWER_INCOMPATIBLE');
  };
  return {
    busy:saving, getState:() => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    refresh() { const available = !isBusy(); if (available !== state.available) set({available}); },
    shown(value) { shown=value; if (shown) void inspect(state.inputChanged); else { check++; cancel(); } },
    inspect:() => void inspect(true),
    selection(message) {
      const key = message.pageId+':'+message.id;
      if (selection === key) return;
      selection = key;
      if (state.pinned) {set({inputChanged:selection!==pinnedSelection});return;}
      set({stale:!!(state.result || state.originalResult || state.originalStop),passportSaved:false});
      void inspect();
    },
    async choosePassport(passportId) {
      const context=state.context;
      if (!negotiated || state.checking || active || !context?.passportCandidates?.some(item=>item.id===passportId)) return;
      const version=++check;
      set({checking:true,error:''});
      try {
        const chosen=await native('choose-passport',{scopeId:context.scopeId,passportId,platform:context.platform},undefined,negotiated.schemaVersion);
        if (version===check) set({checking:false,context:Object.assign({},chosen,{originals:true,platform:context.platform})});
      } catch (error) {
        if (version===check) set({checking:false,error:error.message});
      }
    },
    clarify() {
      const context=state.context;
      if (!context?.originals || !context.passportRevision || !context.missing?.length || active || state.checking || saving()) return;
      pinnedSelection=selection;
      latest=newEditorialAttempt(createOpaqueId(),'clarifying');
      watch('clarifying','stopped');
      set({pinned:true,inputChanged:false,hasDiagnostic:true,clarifyOriginal:true,error:''});
    },
    accept(message) {
      if (message?.type !== 'text-reviewer-reply') return false;
      const waiter = pending.get(message.requestId);
      if (waiter) {
        clearTimeout(waiter.timer); pending.delete(message.requestId);
        if (message.error) waiter.reject(problem(message.error)); else waiter.resolve(message.result);
      }
      return true;
    },
    async start(fields) {
      if (active || state.checking || saving()) return;
      let context = state.context;
      const profile=context?.originals ? negotiated : null;
      const wire=profile?.schemaVersion || WIRE_V2;
      const stop = !state.stale && stopped(state.result) ? state.result.recommendation : null;
      const questions=profile ?
        state.clarifyOriginal ? clarificationFields(Object.assign({},context,{status:'incomplete'})) : [] :
        clarificationFields(context,stop?.reasons);
      if (questions.length && !fields && !state.pinned) {
        pinnedSelection = selection;
        latest = newEditorialAttempt(createOpaqueId(),'clarifying');
        watch('clarifying','stopped');
        set({pinned:true,inputChanged:false,hasDiagnostic:true,error:'',context:Object.assign({},context,{platform:platform()})});
        return;
      }
      if (questions.some(({field}) => !clarificationText(fields?.[field]))) return;
      const clarification = questions.length ? {revision:context.passportRevision,fields:Object.fromEntries(
        questions.map(({field}) => [field,clarificationText(fields[field])]))} : null;
      if (context?.status !== 'ready' && !(profile && ['incomplete','missing'].includes(context?.status)) &&
          (!clarification || context?.status !== 'incomplete')) return;
      if (clarification && isBusy()) return;
      if (!state.pinned) pinnedSelection=selection;
      const op = {id:null,nativeId:null,controller:new AbortController(),headers:null,profile,wire,platform:context.platform || platform(),
        scopeId:context.scopeId,diagnostic:newEditorialAttempt(createOpaqueId(),clarification?'saving-passport':'connecting')};
      op.diagnostic.transport={schemaVersion:wire};
      latest=op.diagnostic;
      active = op;
      op.telemetry = telemetry?.begin('text-reviewer', 'create');
      captureId = null;
      set({phase:clarification ? 'saving-passport' : 'connecting',error:'',
        stale:state.stale || !!(state.result || state.originalResult || state.originalStop) && !stop,
        pinned:true,hasDiagnostic:true,passportSaved:false});
      try {
        if (clarification) {
          op.nativeId = createOpaqueId();
          const saved = await native('clarify-passport',Object.assign({platform:op.platform,scopeId:op.scopeId},clarification),op.nativeId,wire);
          ensureLive(op);
          if (!saved?.saved || !saved.context?.passportRevision) throw problem('TEXT_REVIEWER_PASSPORT_WRITE_FAILED');
          context = Object.assign({},saved.context,{platform:op.platform,scopeId:op.scopeId,originals:!!profile});
          const continueReview=context.status==='ready' || !!profile;
          watch(continueReview?'connecting':'clarifying',continueReview?'running':'stopped');
          set({phase:continueReview?'connecting':'idle',context,result:null,originalResult:null,originalStop:null,
            stale:false,passportSaved:true,clarifyOriginal:false});
          if (!continueReview) return;
        }
        await beforeOperation?.(); ensureLive(op);
        const status = await proxy('/status',{cache:'no-store',signal:op.controller.signal});
        if (!status.available) throw problem(status.error);
        if (profile && !originalProfile(status,wire)) throw problem('TEXT_REVIEWER_DATA_CHANGED');
        ensureLive(op);
        watch('reading');set({phase:'reading'});
        op.nativeId = createOpaqueId();
        const captured = await native('capture',{platform:op.platform,scopeId:op.scopeId,passportRevision:context.passportRevision},op.nativeId,wire);
        ensureLive(op);
        if (captured.status !== 'ready') {
          watch('reading','stopped');
          set({context:Object.assign({},captured,{scopeId:op.scopeId,platform:op.platform,originals:!!profile}),
            phase:'idle',stale:!!(state.result || state.originalResult || state.originalStop)});
          return;
        }
        if (!profile && !scopeValid(captured.data?.scope)) throw problem('TEXT_REVIEWER_CAPTURE_FAILED');
        const evidence=uxWriterEvidence(readUxWriter(),captured.data.uxWriterScope || captured.data.scope,
          status.releaseId,op.platform);
        const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
        op.headers = {'Content-Type':'application/json',[KEY]:Array.from(bytes,byte => byte.toString(16).padStart(2,'0')).join('')};
        const supportsTextRead=!!profile && status.nativeReadVersion===NATIVE_READ;
        if (supportsTextRead) op.headers[NATIVE_READ_HEADER]=NATIVE_READ;
        // Keep the POST response so a cancellation during upload can still cancel the remote run.
        const input=profile ? {schemaVersion:wire,originalRevision:profile.originalRevision,collectorSha256:profile.collectorSha256,
          capture:captured.data.flow,images:captured.data.screenshots,uxWriterStatus:originalUxWriterStatus(evidence),
          ...(wire===WIRE_V4 ? {sectionImage:captured.data.sectionImage} : {})} :
          Object.assign({},captured.data,{schemaVersion:wire,platform:op.platform,uxWriterEvidence:evidence});
        const postHeaders=wire===WIRE_V4 && status.reviewerBody===VISUAL_BODY ?
          {...op.headers,'Content-Type':VISUAL_BODY} : op.headers;
        watch('uploading');set({phase:'uploading'});
        let run = await proxy('/runs',{method:'POST',headers:postHeaders,body:JSON.stringify(input)},profile);
        checkRun(run); op.id=run.id;
        ensureLive(op);adopt(op,run);
        const screenIds=new Set(supportsTextRead ? captured.data.flow.screens.map(screen=>screen.id) : []);
        const answered=new Set();
        while (['awaiting_approval','analyzing'].includes(run.status)) {
          if (state.phase !== run.status) {watch(run.status);set({phase:run.status});}
          const ticket=supportsTextRead && run.status==='analyzing' ?
            nativeReadRequest(run,'reviewer-texts',screenIds,wire===WIRE_V4) : null;
          if (ticket && !answered.has(ticket.id)) {
            let rows;
            op.nativeReadId=createOpaqueId();
            try {
              rows=await native('read-texts',{captureId:captured.captureId,revision:captured.data.scope.revision,screenIds:ticket.screenIds},op.nativeReadId,wire);
            } catch (error) {
              rows=error.code==='TEXT_REVIEWER_STALE' ? 'stale' :
                ticket.screenIds.map(screenId=>({screenId,status:'unavailable',reason:'TEXTS_UNVERIFIED'}));
            } finally { op.nativeReadId=null; }
            ensureLive(op);
            answered.add(ticket.id);
            const path='/runs/'+op.id;
            const transport={headers:op.headers,signal:op.controller.signal};
            run=await proxy(path,{...transport,headers:postHeaders,method:'POST',body:JSON.stringify(nativeReadResponse(ticket,rows))},profile)
              .catch(error=>{
                if (error.code!=='EDITORIAL_NATIVE_READ_UNAVAILABLE') throw error;
                return proxy(path,transport,profile);
              });
          } else {
            await new Promise(resolve => setTimeout(resolve,550));
            ensureLive(op);
            run=await proxy('/runs/'+op.id,{headers:op.headers,signal:op.controller.signal},profile);
          }
          checkRun(run);
          if (run.id !== op.id) throw problem('TEXT_REVIEWER_INCOMPATIBLE');
          ensureLive(op);adopt(op,run);
        }
        if (run.status === 'cancelled') {op.telemetry?.finish('cancelled');watch(state.phase,'cancelled');set({phase:'idle',error:'Ревью остановлено.'});return;}
        if (run.status !== 'completed') throw problem(run.error);
        if (profile) {
          const result=run.result;
          if (result?.status==='stopped' && result.review===null && result.csv===null &&
              Array.isArray(result.questions) && result.questions.every(question=>typeof question==='string' && question.trim())) {
            op.telemetry?.finish('partial', {}, [], run.skillVersion || run.editorialDiagnostics?.skillVersion);
            watch(state.phase,'stopped');
            set({phase:'idle',result:null,originalResult:null,originalStop:result.questions,stale:false,saved:false});
            return;
          }
          if (result?.status!=='reviewed' || result.editorDecision?.status!=='pending')
            throw problem('TEXT_REVIEWER_RESPONSE_INVALID');
          const verified=await native('accept-original',{captureId:captured.captureId,review:result.review,
            ...(wire===WIRE_V4 ? {renderInput:result.renderInput,csv:result.csv} : {})},undefined,wire);
          ensureLive(op);
          if (!verified?.view || typeof verified.csv!=='string' || result.csv!==verified.csv)
            throw problem('TEXT_REVIEWER_RESPONSE_INVALID');
          captureId=captured.captureId;resultWire=wire;originalCsv=verified.csv;
          watch(state.phase,verified.view.review.verdict==='stopped'?'stopped':'completed');
          set({phase:'idle',result:null,originalResult:verified.view,originalStop:null,stale:false,saved:false});
          op.telemetry?.finish(verified.view.review.verdict === 'stopped' ? 'partial' : 'completed', {}, [], run.skillVersion || run.editorialDiagnostics?.skillVersion);
          return;
        }
        if (run.result?.schemaVersion !== WIRE_V2 || !resultValid(run.result)) throw problem('TEXT_REVIEWER_RESPONSE_INVALID');
        if (!stopped(run.result) && (run.result.run !== (captured.data.history?.run || 0) + 1 ||
            JSON.stringify(run.result.screens.map(screen => screen.id)) !== JSON.stringify(captured.data.screens.map(screen => screen.id))))
          throw problem('TEXT_REVIEWER_RESPONSE_INVALID');
        captureId = stopped(run.result) ? null : captured.captureId;
        resultWire=wire;originalCsv=null;
        watch(state.phase,stopped(run.result)?'stopped':'completed');
        set({phase:'idle',result:run.result,originalResult:null,originalStop:null,stale:false,saved:false,
          context:Object.assign({},context,{status:'ready',platform:op.platform,passportRevision:captured.passportRevision || context.passportRevision})});
        op.telemetry?.finish(stopped(run.result) ? 'partial' : 'completed', {}, [], run.skillVersion || run.editorialDiagnostics?.skillVersion);
      } catch (error) {
        cancelRemote(op);
        if (active === op) {
          op.telemetry?.finish('failed');
          if (error.inputFailure) Object.assign(op.diagnostic.transport,error.inputFailure);
          watch(state.phase,'failed',error.code);
          set({phase:'idle',error:error instanceof TypeError ? problem().message : error.message,
            stale:state.stale || !clarification && ['TEXT_REVIEWER_STALE','EDITORIAL_NATIVE_READ_STALE'].includes(error.code)});
        }
      } finally {
        op.telemetry?.finish('interrupted');
        if (active === op) active = null;
      }
    },
    cancel,
    async save() {
      if (active || saving() || isBusy() || state.stale || state.saved || !(state.result || state.originalResult) || !captureId) return;
      watch('saving');set({phase:'saving',error:''});
      try {
        const saved = await native('save',{captureId,result:state.result,platform:state.context.platform},undefined,resultWire);
        if (!saved?.frameId) throw problem('TEXT_REVIEWER_WRITE_FAILED');
        watch('saving','completed');set({phase:'idle',saved:true,context:Object.assign({},state.context,{previous:true})});
      } catch (error) { watch('saving','failed',error.code);set({phase:'idle',error:error.message,stale:state.stale || error.code === 'TEXT_REVIEWER_STALE'}); }
    },
    async focus(screenId) {
      if (state.stale) return;
      try { await native('focus',{screenId},undefined,resultWire); }
      catch (error) { set({error:error.message}); }
    },
    downloadDiagnostic() {
      if (latest) downloadEditorialDiagnostics('text-reviewer',latest);
    },
    download() {
      const csv=state.originalResult ? originalCsv : state.result && !stopped(state.result) ? reviewCsv(state.result) : null;
      if (!csv) return;
      const url = URL.createObjectURL(new Blob([csv.startsWith('\ufeff') ? csv : '\ufeff'+csv],{type:'text/csv;charset=utf-8'}));
      const link=document.createElement('a'); link.href=url; link.download='editorial-review.csv'; link.click();
      setTimeout(() => URL.revokeObjectURL(url),1000);
    },
  };
}

module.exports = { createTextReviewerClient, progress };
