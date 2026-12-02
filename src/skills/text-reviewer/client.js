const {createOpaqueId} = require('../../design-check/opaque-id');
const {WIRE,WIRE_V2,resultValid,reviewCsv,scopeValid,uxWriterEvidence,stopped} = require('./protocol');
const KEY = 'X-Apollo-Text-Reviewer-Key';
const progress = {
  connecting:'Проверяем поддержку редакторского ревью в Proxy…',
  reading:'Готовим скриншоты и паспорт задачи…', awaiting_approval:'Подтвердите отправку данных в Apollo Proxy.',
  analyzing:'Проверяем тексты и сценарий…', saving:'Сохраняем ревью в Figma…',
};
const messages = {
  OPENROUTER_DISABLED:'Включите OpenRouter в Apollo Proxy.',
  OPENROUTER_PROXY_REQUIRED:'Запустите Proxy через миниапп Apollo Proxy.',
  OPENROUTER_APPROVAL_REQUIRED:'Отправка в OpenRouter не подтверждена.',
  OPENROUTER_KEY_REQUIRED:'Подключите API-ключ OpenRouter в настройках Proxy.',
  OPENROUTER_KEY_REJECTED:'OpenRouter отклонил ключ. Проверьте подключение в Proxy.',
  OPENROUTER_CREDITS_REQUIRED:'Проверьте баланс или лимит ключа OpenRouter.',
  OPENROUTER_RATE_LIMIT:'OpenRouter ограничил число запросов. Повторите позже.',
  OPENROUTER_TIMEOUT:'OpenRouter не ответил вовремя. Повторите ревью.',
  OPENROUTER_UNAVAILABLE:'OpenRouter недоступен. Повторите позже.',
  TEXT_REVIEWER_APPROVAL_INCOMPATIBLE:'Обновите миниапп Apollo Proxy до версии с редакторским ревью.',
  TEXT_REVIEWER_DATA_REQUIRED:'В Proxy нужен пакет данных с редакторским ревью.',
  TEXT_REVIEWER_DATA_CHANGED:'Данные Proxy изменились. Запустите ревью заново.',
  TEXT_REVIEWER_CAPTURE_LIMIT:'В выделении слишком много данных для одного ревью. Выберите меньшую часть флоу.',
  TEXT_REVIEWER_IMAGE_LIMIT:'Скриншоты слишком большие. Уменьшите выделение.',
  TEXT_REVIEWER_CAPTURE_FAILED:'Не удалось прочитать выделение или получить скриншоты.',
  TEXT_REVIEWER_SELECTION_REQUIRED:'Выделите секцию, группу или экраны вместе с паспортом задачи.',
  TEXT_REVIEWER_AREA_INVALID:'Не удалось прочитать размеры экранов. Проверьте выделение.',
  TEXT_REVIEWER_INPUT_INVALID:'Proxy отклонил данные флоу. Проверьте выделение и паспорт.',
  TEXT_REVIEWER_RESPONSE_INVALID:'Не удалось прочитать ответ модели. Повторите ревью.',
  TEXT_REVIEWER_RUN_UNAVAILABLE:'Результат запуска больше недоступен. Запустите ревью заново.',
  TEXT_REVIEWER_HISTORY_CONFLICT:'Найдена конфликтующая или повреждённая история ревью этого флоу.',
  TEXT_REVIEWER_HISTORY_LIMIT:'Слишком много открытых рекомендаций для истории ревью.',
  TEXT_REVIEWER_STALE:'Макет, паспорт или история изменились. Запустите ревью заново.',
  TEXT_REVIEWER_WRITE_FAILED:'Не удалось сохранить ревью в Figma. Можно скачать CSV.',
  TEXT_REVIEWER_BUSY:'Дождитесь завершения другой операции Apollo.',
  TEXT_REVIEWER_INCOMPATIBLE:'Обновите Apollo Proxy до версии с поддержкой редакторского ревью v2.',
};
const problem = code => Object.assign(Error(messages[code] || 'Не удалось связаться с Apollo Proxy.'),{code});

function createTextReviewerClient({send,endpoint,request = fetch,beforeOperation,platform = () => 'ab',readUxWriter = () => null,isBusy = () => false,onChange = () => {}}) {
  let state = {phase:'idle',context:null,checking:false,result:null,error:'',stale:false,saved:false,available:true};
  let active = null, captureId = null, selection = '', shown = false, check = 0;
  const pending = new Map(), listeners = new Set();
  function set(patch) {
    state = Object.assign({},state,patch);
    for (const listener of listeners) listener();
    onChange();
  }
  function native(operation,payload,requestId = createOpaqueId()) {
    return new Promise((resolve,reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(problem(operation === 'save' ? 'TEXT_REVIEWER_WRITE_FAILED' : 'TEXT_REVIEWER_CAPTURE_FAILED'));
      },operation === 'inspect' ? 10000 : 135000);
      pending.set(requestId,{resolve,reject,timer});
      send({type:'text-reviewer-request',schemaVersion:WIRE_V2,requestId,operation,payload});
    });
  }
  async function proxy(path,init) {
    const response = await request(endpoint+path,init);
    const json = await response.json().catch(() => null);
    if (!response.ok) throw problem(response.status === 404 && (path === '/status' || path === '/runs') ? 'TEXT_REVIEWER_INCOMPATIBLE' : json?.error);
    if (path === '/status') {
      if (json?.schemaVersion !== WIRE || !Array.isArray(json.schemaVersions) ||
          !json.schemaVersions.includes(WIRE_V2) || typeof json.available !== 'boolean') throw problem('TEXT_REVIEWER_INCOMPATIBLE');
    } else if (json?.schemaVersion !== WIRE_V2) throw problem('TEXT_REVIEWER_INCOMPATIBLE');
    return json;
  }
  async function inspect() {
    if (!shown || active || state.phase === 'saving') return;
    const version = ++check;
    set({checking:true,context:null});
    try {
      const context = await native('inspect',{platform:platform()});
      if (version === check) set({context,checking:false});
    } catch (error) { if (version === check) set({checking:false,context:{status:'error'},error:error.message}); }
  }
  function cancelRemote(op) {
    if (!op.id || op.remoteCancelled) return;
    op.remoteCancelled = true;
    void proxy('/runs/'+op.id+'/cancel',{method:'POST',headers:op.headers,signal:AbortSignal.timeout(8000),keepalive:true}).catch(() => {});
  }
  function cancel() {
    if (!active) return;
    const op = active;
    active = null;
    op.controller.abort(); cancelRemote(op);
    if (op.nativeId) {
      const waiter = pending.get(op.nativeId);
      if (waiter) { clearTimeout(waiter.timer); pending.delete(op.nativeId); waiter.reject(problem('TEXT_REVIEWER_STALE')); }
      send({type:'text-reviewer-request',schemaVersion:WIRE_V2,requestId:op.nativeId,operation:'cancel',payload:null});
    }
    set({phase:'idle',error:'Ревью остановлено.'});
  }
  const ensureLive = op => { if (active !== op || op.platform !== platform()) throw problem('TEXT_REVIEWER_STALE'); };
  const checkRun = run => {
    if (!/^run_[a-f0-9-]{36}$/.test(run?.id || '') || !['awaiting_approval','analyzing','completed','failed','cancelled'].includes(run.status))
      throw problem('TEXT_REVIEWER_INCOMPATIBLE');
  };
  return {
    busy:() => state.phase === 'saving', getState:() => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    refresh() { const available = !isBusy(); if (available !== state.available) set({available}); },
    shown(value) { shown=value; if (shown) void inspect(); else { check++; cancel(); } },
    inspect,
    selection(message) {
      const key = message.pageId+':'+message.id;
      if (selection === key) return;
      selection = key;
      cancel();
      if (state.result) set({stale:true});
      void inspect();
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
    async start() {
      if (active || state.checking || state.context?.status !== 'ready' || state.phase === 'saving') return;
      const op = {id:null,nativeId:null,controller:new AbortController(),headers:null,platform:platform()};
      active = op;
      captureId = null;
      set({phase:'connecting',error:'',stale:!!state.result});
      try {
        await beforeOperation?.(); ensureLive(op);
        const status = await proxy('/status',{signal:AbortSignal.any([op.controller.signal,AbortSignal.timeout(15000)])});
        if (!status.available) throw problem(status.error);
        ensureLive(op);
        set({phase:'reading'});
        op.nativeId = createOpaqueId();
        const captured = await native('capture',{platform:op.platform},op.nativeId);
        ensureLive(op);
        if (captured.status !== 'ready') { set({context:captured,phase:'idle'}); return; }
        if (!scopeValid(captured.data?.scope)) throw problem('TEXT_REVIEWER_CAPTURE_FAILED');
        const evidence = uxWriterEvidence(readUxWriter(),captured.data.scope,status.releaseId,op.platform);
        const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
        op.headers = {'Content-Type':'application/json',[KEY]:Array.from(bytes,byte => byte.toString(16).padStart(2,'0')).join('')};
        let run = await proxy('/runs',{method:'POST',headers:op.headers,signal:AbortSignal.timeout(25000),
          body:JSON.stringify(Object.assign({},captured.data,{schemaVersion:WIRE_V2,platform:op.platform,uxWriterEvidence:evidence}))});
        checkRun(run); op.id=run.id;
        ensureLive(op);
        const deadline = Date.now()+230000;
        while (['awaiting_approval','analyzing'].includes(run.status)) {
          if (Date.now() >= deadline) throw problem('OPENROUTER_TIMEOUT');
          if (state.phase !== run.status) set({phase:run.status});
          await new Promise(resolve => setTimeout(resolve,550));
          ensureLive(op);
          run=await proxy('/runs/'+op.id,{headers:op.headers,signal:AbortSignal.any([op.controller.signal,AbortSignal.timeout(12000)])});
          checkRun(run);
          if (run.id !== op.id) throw problem('TEXT_REVIEWER_INCOMPATIBLE');
          ensureLive(op);
        }
        if (run.status !== 'completed') throw problem(run.error);
        if (run.result?.schemaVersion !== WIRE_V2 || !resultValid(run.result)) throw problem('TEXT_REVIEWER_RESPONSE_INVALID');
        if (!stopped(run.result) && (run.result.run !== (captured.data.history?.run || 0) + 1 ||
            JSON.stringify(run.result.screens.map(screen => screen.id)) !== JSON.stringify(captured.data.screens.map(screen => screen.id))))
          throw problem('TEXT_REVIEWER_RESPONSE_INVALID');
        captureId = stopped(run.result) ? null : captured.captureId;
        set({phase:'idle',result:run.result,stale:false,saved:false});
      } catch (error) {
        cancelRemote(op);
        if (active === op) set({phase:'idle',error:error instanceof TypeError ? problem().message : error.message});
      } finally { if (active === op) active = null; }
    },
    cancel,
    async save() {
      if (active || state.phase === 'saving' || isBusy() || state.stale || state.saved || !state.result || !captureId) return;
      set({phase:'saving',error:''});
      try {
        const saved = await native('save',{captureId,result:state.result,platform:platform()});
        if (!saved?.frameId) throw problem('TEXT_REVIEWER_WRITE_FAILED');
        set({phase:'idle',saved:true,context:Object.assign({},state.context,{previous:true})});
      } catch (error) { set({phase:'idle',error:error.message,stale:state.stale || error.code === 'TEXT_REVIEWER_STALE'}); }
    },
    async focus(screenId) {
      if (state.stale) return;
      try { await native('focus',{screenId}); }
      catch (error) { set({error:error.message}); }
    },
    download() {
      if (!state.result || stopped(state.result)) return;
      const url = URL.createObjectURL(new Blob([reviewCsv(state.result)],{type:'text/csv;charset=utf-8'}));
      const link=document.createElement('a'); link.href=url; link.download='editorial-review.csv'; link.click();
      setTimeout(() => URL.revokeObjectURL(url),1000);
    },
  };
}

module.exports = { createTextReviewerClient, progress };
