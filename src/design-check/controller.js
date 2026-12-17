const { DEFAULT_SETTINGS, PREFERENCE_VERSION, CONTEXT_FIELDS, validSetting } = require("./definitions");
const { parseMarkdownBlocks, normalizeMarkdownSource } = require('./markdown');
const { parseInlineTokens } = require('./markdown-inline');
const clone = value => JSON.parse(JSON.stringify(value));
const finalClassifications = new Set(['compliant', 'allowed', 'not-applicable']);
function askSources(text) {
  const links = new Map();
  function inline(value, depth = 0) {
    if (depth >= 16) return;
    for (const token of parseInlineTokens(value)) {
      if (token.type === 'link' && token.href && token.href.length <= 2048 && !new URL(token.href).username && !new URL(token.href).password) {
        const title = token.text.slice(0, 240) || token.href.slice(0, 240);
        const help = token.href.startsWith('https://xlink.achat.best/join/chat/') && title.replace(/[«»]/g, '') === 'DS ABM :: Скорая помощь по дизайну';
        if (!links.has(token.href)) links.set(token.href, { url: token.href, title, kind: help ? 'help' : 'source' });
      } else if (token.type === 'strong' || token.type === 'em') inline(token.text, depth + 1);
    }
  }
  for (const block of parseMarkdownBlocks(normalizeMarkdownSource(text))) {
    if (block.type === 'code') continue;
    if (block.text) inline(block.text);
    for (const item of block.items || []) inline(item);
    for (const cell of block.headers || []) inline(cell);
    for (const row of block.rows || []) for (const cell of row) inline(cell);
  }
  return { sources: [...links.values()].slice(0, 32), sources_complete: links.size <= 32 };
}

/** Callback port, not a replacement Figma message router or audit engine. */
function createDesignCheckController(options = {}) {
  const definitions = options.tabs || [];
  const sourceOnly = options.preferenceScope === 'agent-source';
  const listeners = new Set(), revisions = {}, settingCapabilities = options.settingCapabilities || {};
  const chatOperations = new Map();
  let destroyed = false, sequence = 0, loadSequence = 0, saveQueue = Promise.resolve();
  let activeChat = null, activeAudit = null, proxySequence = 0, pendingCheck=null, preflightPending=false;
  async function prepareOperation(before = options.beforeOperation) {
    if (preflightPending) return false;
    preflightPending=true;
    try { await before(); return !destroyed; }
    catch { return false; }
    finally { preflightPending=false; }
  }
  let state = { settings: clone(DEFAULT_SETTINGS), selectedTab: 'current', view: 'audit', mode: 'check', generationAvailable: false,
    settingsNotice: '', preferenceStatus: 'session-only', preferenceError: '',
    auditReady: false, auditBusy: false, auditStopping:false, auditCancelled:false,auditNotice:'',auditFailures:[], auditProgress: '', auditStale: false, auditError: '', audit: null, contextKey: null,
    v3Audit: options.auditEngine === 'v3' ? {result:null,runId:null,stale:false,texts:{result:null,capture:null,runId:null,stale:false},busy:false,kind:null,progress:'',error:'',notice:''} : null,
    documentPageAvailable: false, documentActions:null,documentAction:{busy:false,status:'idle',message:''},
    documentAudit: { status: 'idle', requestId: null, result: null, error: '' },
    tabs: Object.fromEntries(definitions.map(tab => [tab.id, { status: 'not-connected', count: null, items: [] }])),
    chat: { open: false, source: 'codex', busy: false, messages: [], error: '', notice: '', unreadCount: 0,
      transport: options.dialogue ? 'configured' : 'not-connected', cancelScope: options.dialogue?.cancelScope || null,
      proxy: { available: null, version: null, busy: null } } };

  function emit(update) {
    if (destroyed) return;
    state = Object.assign({}, state, update);
    for (const listener of listeners) listener();
  }
  function setChat(update) { emit({ chat: Object.assign({}, state.chat, update) }); }
  // Keep platform visibility independent of customization visibility.
  function getVisibleTabs() {
    return definitions.filter(tab => !(state.settings.hideCustomizations && ['changes', 'changesWip'].includes(tab.id))
      && !(tab.id === 'themization' && ['iOS', 'Android'].includes(state.settings.pickerLabel)));
  }
  function selectVisibleTab(settings) {
    const available = definitions.filter(tab => !(settings.hideCustomizations && ['changes', 'changesWip'].includes(tab.id))
      && !(tab.id === 'themization' && ['iOS', 'Android'].includes(settings.pickerLabel)));
    return available.some(tab => tab.id === state.selectedTab) ? state.selectedTab : available[0]?.id || null;
  }
  function getTabItems(id) {
    const items = state.tabs[id]?.items || [];
    return id === 'changes' && settingCapabilities.showExpectedCustomizations === true && !state.settings.showExpectedCustomizations
      ? items.filter(item => item.classification !== 'allowed') : items.slice();
  }
  function preferences() {
    // Other v3 runtime flags stay session-only; catalog choice is restored as a preference, never as audit evidence.
    const settings = { connectCatalogs: state.settings.connectCatalogs };
    if (!sourceOnly) for (const key of ['pageTypeId', 'channelId', 'pickerLabel', 'compact', 'showExpectedCustomizations', 'hideCustomizations']) settings[key] = state.settings[key];
    return { schemaVersion: PREFERENCE_VERSION, settings, agentSource: state.chat.source };
  }
  function persist(key) {
    if (sourceOnly && key !== 'agentSource' && key !== 'connectCatalogs') return Promise.resolve();
    if (!options.preferences?.save) return Promise.resolve();
    const value = preferences();
    emit({ preferenceStatus: 'saving', preferenceError: '' });
    saveQueue = saveQueue.catch(() => {}).then(() => options.preferences.save(value)).then(() => {
      if (JSON.stringify(preferences()) === JSON.stringify(value)) emit({ preferenceStatus: 'saved', preferenceError: '' });
    }).catch(error => emit({ preferenceStatus: 'error', preferenceError: error.message || 'Не удалось сохранить настройки.' }));
    return saveQueue;
  }
  async function restorePreferences() {
    if (!options.preferences?.load) return;
    const ticket = ++loadSequence, observed = Object.assign({}, revisions);
    emit({ preferenceStatus: 'loading', preferenceError: '' });
    try {
      const value = await options.preferences.load();
      if (destroyed || ticket !== loadSequence) return;
      if (value == null) { emit({ preferenceStatus: 'ready' }); return; }
      const keys = sourceOnly ? ['connectCatalogs'] : ['pageTypeId', 'channelId', 'pickerLabel', 'compact', 'showExpectedCustomizations', 'hideCustomizations', 'connectCatalogs'];
      if (value.schemaVersion !== PREFERENCE_VERSION || !value.settings || typeof value.settings !== 'object'
        || Object.keys(value.settings).some(key => !keys.includes(key) || !validSetting(key, value.settings[key]))
        || !['langflow', 'codex'].includes(value.agentSource)) throw new TypeError('Сохранённые настройки несовместимы. Тип страницы не подтверждён.');
      const settings = Object.assign({}, state.settings);
      for (const key of keys) if (Object.hasOwn(value.settings, key) && revisions[key] === observed[key]) settings[key] = value.settings[key];
      const canRestoreSource = revisions.agentSource === observed.agentSource && !state.chat.busy && !state.chat.messages.length;
      // The chat uses Proxy's selected CLI; migrate the retired hidden Langflow preference.
      const source = canRestoreSource ? 'codex' : state.chat.source;
      emit({ settings, selectedTab: selectVisibleTab(settings), preferenceStatus: 'ready', preferenceError: '',
        settingsNotice: sourceOnly ? '' : 'Восстановлены настройки интерфейса. Контекст проверки задаётся отдельно.',
        chat: Object.assign({}, state.chat, { source }) });
      if (canRestoreSource && value.agentSource === 'langflow') void persist('agentSource');
    } catch (error) {
      if (!destroyed && ticket === loadSequence) emit({ preferenceStatus: 'error', preferenceError: error.message });
    }
  }
  function updateSetting(key, value) {
    if (!validSetting(key, value) || state.documentAction.busy || state.auditBusy || ['loading','cancelling'].includes(state.documentAudit.status) || destroyed) return false;
    if (['shellAuditEnabled', 'experimentalContractV2Enabled', 'showExpectedCustomizations'].includes(key) && settingCapabilities[key] !== true) return false;
    if (key === 'pickerLabel' && value !== state.settings.pickerLabel && (state.chat.busy || state.chat.proxy.busy === true)) return false;
    revisions[key] = (revisions[key] || 0) + 1;
    const settings = Object.assign({}, state.settings); settings[key] = value;
    emit({ settings, selectedTab: selectVisibleTab(settings), settingsNotice: key === 'connectCatalogs'
      ? (value ? 'Каталожный пилот включён.' : 'Каталожный пилот выключен.')
      : CONTEXT_FIELDS.has(key) ? 'Настройка выбрана. Применение в проверке требует подключённого обработчика.' : '' });
    if (options.onSettingChange) {
      const current = revisions[key];
      const reject = error => { if (revisions[key] === current) emit({ settingsNotice: error.message || 'Не удалось применить настройку.' }); };
      try { Promise.resolve(options.onSettingChange(key, value, clone(settings))).catch(reject); } catch (error) { reject(error); }
    }
    void persist(key); return true;
  }
  function selectTab(id) {
    if (!getVisibleTabs().some(tab => tab.id === id)) return false;
    const settings = Object.assign({}, state.settings, { compact: false });
    emit({ selectedTab: id, view: 'audit', settings });
    options.onTabSelect?.(id); return true;
  }
  function setMode(mode) {
    if (destroyed || !['check', 'generation', 'skills'].includes(mode)) return false;
    if (mode === 'generation' && !state.generationAvailable) return false;
    emit({ mode, chat: Object.assign({}, state.chat, { open: false }) }); return true;
  }
  function setGenerationAvailable(value) {
    const generationAvailable = value === true;
    if (generationAvailable === state.generationAvailable) return;
    emit({ generationAvailable, mode: !generationAvailable && state.mode === 'generation' ? 'check' : state.mode });
  }
  function setView(view) {
    if (!['audit', 'report'].includes(view)) return false;
    emit({ view }); options.onViewChange?.(view); return true;
  }
  function setAudit(audit,extra={}) {
    if (!audit?.auditId || !Array.isArray(audit.result?.engine?.evaluations)) throw new TypeError('Expected an existing v4 audit result.');
    activeAudit = null;
    const tabs = clone(state.tabs);
    const items = audit.result.engine.evaluations.filter(entry => !finalClassifications.has(entry.classification) || entry.classification === 'allowed');
    if (tabs.changes) tabs.changes = { status: 'available', count: items.length, items,
      scope: audit.result.coverage?.scope || null, executionComplete: audit.result.coverage?.executionComplete === true };
    emit(Object.assign({ audit, auditBusy: false, auditStopping:false,auditCancelled:false,auditNotice:'',auditProgress: '', auditStale: false, auditError: '', tabs },extra));
  }
  function setDocumentPageAvailable(value) {
    if (state.documentPageAvailable !== Boolean(value)) emit({ documentPageAvailable: Boolean(value) });
  }
  function beginContractAudit(requestId) {
    // A late storage reply cannot change the mechanism of an accepted run.
    revisions.connectCatalogs = (revisions.connectCatalogs || 0) + 1;
    activeAudit = requestId;if(pendingCheck?.requestId===requestId){pendingCheck.needsContract=true;pendingCheck.contract=null;}
    emit({ auditStopping:false,auditCancelled:false,auditNotice:'',auditStale: Boolean(state.audit), auditBusy: true, auditProgress: '', auditError: '' });
  }
  async function startDocumentAudit() {
    if(options.auditEngine==='v3')return startAudit();
    if (!state.documentPageAvailable || state.documentAction.busy || state.auditBusy || ['loading','cancelling'].includes(state.documentAudit.status) || destroyed || !options.onDocumentAudit) return false;
    if (options.beforeOperation && !await prepareOperation()) return false;
    if (options.beforeOperation && (!state.auditReady || state.auditBusy || state.documentAction.busy || ['loading','cancelling'].includes(state.documentAudit.status))) return false;
    revisions.connectCatalogs = (revisions.connectCatalogs || 0) + 1;
    emit({auditNotice:''});const requestId = `design-check-audit-${++sequence}`;pendingCheck={requestId,needsContract:false,contract:null,native:null,previousDocument:state.documentAudit,contractError:null};
    try { await options.onDocumentAudit({ requestId, uiPreferences: clone(state.settings) }); }
    catch (error) { emit({ documentAudit: { status: state.documentAudit.result ? 'stale' : 'error', requestId, result: state.documentAudit.result, error: error.message || 'Не удалось начать проверку документа.' } }); }
    return true;
  }
  function recordAuditFailure(value){if(!require('../document-audit/protocol').failureValid(value)||state.auditFailures.some(v=>v.errorId===value.errorId))return;const all=state.auditFailures.concat(value);emit({auditFailures:all.length<=20?all:[all[0],...all.slice(-19)]});}
  function failedPair(){
    const old=pendingCheck.previousDocument,native=pendingCheck.native,history=native?.failures||state.documentAudit.failures,error=pendingCheck.contractError;
    const fresh=native?.status==='available'&&native.result?.runId===pendingCheck.requestId+':native'&&require('../document-audit/protocol').resultValid(native.result);
    pendingCheck=null;
    emit({auditBusy:false,auditStopping:false,auditStale:Boolean(state.audit),auditError:error,auditProgress:'',documentAudit:Object.assign({},fresh?native:old,{status:fresh?'available':old.result?'stale':'error',progress:'',failures:history,error:fresh?'Проверки свойств, стилей и токенов сохранены. Правила компонентов не проверены.':'Новая проверка не завершена. Доступные результаты сохранены.'})});
  }
  function setDocumentAudit(value) {
    if(pendingCheck&&value.requestId===pendingCheck.requestId+':native'&&value.status!=='available')pendingCheck.native=null;
    if(pendingCheck&&value.requestId===pendingCheck.requestId+':native'&&['available','error'].includes(value.status)&&pendingCheck.needsContract){
      pendingCheck.native=value.status==='available'?value:Object.assign({},value,{result:value.result?.runId===value.requestId?value.result:null});
      if(pendingCheck.contractError){failedPair();return;}
      if(!pendingCheck.contract){emit({documentAudit:Object.assign({},state.documentAudit,{status:'loading',progress:'Ожидаем проверку контрактов…',failures:value.failures})});return;}
      const contract=pendingCheck.contract,native=pendingCheck.native;pendingCheck=null;setAudit(contract,{documentAudit:native});return;
    }
    emit({documentAudit:value,auditStopping:state.auditStopping&&(state.auditBusy||value.status==='cancelling')});
  }
  function stopAudit(reason='user'){
    if(destroyed||state.auditStopping||state.documentAction.busy||!state.auditBusy&&!['loading','cancelling'].includes(state.documentAudit.status)||!options.onStopAudit)return false;
    const nativeFailure=pendingCheck?.native?.status==='error'?pendingCheck.native:null;
    // A failed native branch has no pending cancellation reply to clear loading.
    const documentAudit=nativeFailure?Object.assign({},state.documentAudit,{status:state.documentAudit.result?'stale':'error',error:nativeFailure.error,progress:'',cancelled:true}):state.documentAudit;
    pendingCheck=null;emit({documentAudit,auditStopping:true,auditNotice:reason==='offline'?'Потеряно соединение с интернетом. Проверка остановлена; доступные результаты сохранены.':'Проверка остановлена. Доступные результаты сохранены.'});options.onStopAudit();return true;
  }
  function acceptAuditCancelled(requestId){
    if(!requestId||activeAudit!==requestId)return false;
    activeAudit=null;pendingCheck=null;emit({auditBusy:false,auditCancelled:true,auditProgress:'',auditError:'',auditStopping:state.documentAudit.status==='cancelling'});return true;
  }
  function setTabData(id, data) {
    if (!Object.hasOwn(state.tabs, id) || !data || !['available', 'not-connected', 'incomplete'].includes(data.status)
      || !Array.isArray(data.items) || data.status !== 'not-connected' && (!data.scope || typeof data.executionComplete !== 'boolean')) throw new TypeError('Tab coverage must be explicit.');
    const tabs = Object.assign({}, state.tabs); tabs[id] = Object.assign({}, data, { count: data.status === 'not-connected' ? null : data.items.length }); emit({ tabs });
  }
  function acceptAuditResult(requestId, audit) {
    if (destroyed || !requestId || activeAudit !== requestId) return false;
    if(pendingCheck?.requestId===requestId&&pendingCheck.needsContract){pendingCheck.contract=audit;if(!pendingCheck.native){emit({auditBusy:false,auditProgress:'Ожидаем проверку документа…'});return true;}const native=pendingCheck.native;pendingCheck=null;setAudit(audit,{documentAudit:native});return true;}
    setAudit(audit); return true;
  }
  function acceptAuditError(requestId, message) {
    if (destroyed || !requestId || activeAudit !== requestId) return false;
    activeAudit=null;if(pendingCheck?.requestId===requestId){pendingCheck.contractError=message;if(pendingCheck.native){failedPair();return true;}}emit({auditBusy:false,auditStopping:false,auditProgress:'',auditError:message}); return true;
  }
  function setV3AuditState(value){
    if(options.auditEngine!=='v3'||destroyed)return;
    emit({v3Audit:value,auditBusy:value.busy,auditStopping:value.stopping===true,auditProgress:value.progress||'',auditError:value.error||'',auditNotice:value.notice||'',auditStale:value.stale===true,auditCancelled:!!value.notice&&!value.error,documentAction:value.operation||{busy:false,status:'idle',message:''}});
  }
  async function startAudit(kind='components') {
    if (!state.auditReady || state.auditBusy || !options.onAudit) return false;
    const before = options.beforeAudit ? () => options.beforeAudit(kind) : options.beforeOperation;
    if (before && !await prepareOperation(before)) return false;
    if (!state.auditReady || state.auditBusy) return false;
    const requestId = `design-check-audit-${++sequence}`;
    if(options.auditEngine==='v3'){
      emit({auditBusy:true,auditStopping:false,auditCancelled:false,auditProgress:'Подключаем данные проверки…',auditError:'',auditNotice:''});
      try{const accepted=await options.onAudit({requestId,kind,uiPreferences:clone(state.settings)});if(accepted===false)emit({auditBusy:false});}
      catch(error){emit({auditBusy:false,auditError:error.message||'Не удалось начать проверку.'});}return true;
    }
    beginContractAudit(requestId);
    try {
      const result = await options.onAudit({ requestId, uiPreferences: clone(state.settings) });
      if (!destroyed && activeAudit === requestId && result) setAudit(result);
    } catch (error) {
      acceptAuditError(requestId, error.message);
    }
    return true;
  }
  function invalidateAudit() {
    activeAudit = null;
    emit({ audit: null, auditBusy: false, auditError: '', tabs: Object.fromEntries(definitions.map(tab => [tab.id, { status: 'not-connected', count: null, items: [] }])) });
  }
  function setProxyStatus(proxy) {
    if (destroyed || !proxy || ![true, false, null].includes(proxy.available)) return;
    ++proxySequence;
    const busy = typeof proxy.busy === 'boolean' ? proxy.busy : null;
    const nextProxy = { available: proxy.available, version: typeof proxy.version === 'string' ? proxy.version : null, busy,
      compatibility: proxy.compatibility || (proxy.available === false ? null : state.chat.proxy.compatibility) || null };
    if (busy === true && activeChat && state.chat.busy) activeChat.serverBusyObserved = true;
    if (state.chat.cancelScope !== 'server-request' && busy === false && activeChat?.serverBusyObserved && state.chat.busy) {
      const pending = activeChat; activeChat = null; pending.abort.abort();
      setChat({ proxy: nextProxy, busy: false, notice: '', error: 'Ответ сервера не дошёл до Apollo. Повтори вопрос.' });
      return;
    }
    setChat({ proxy: nextProxy, cancelScope: proxy.cancelScope === 'server-request' ? 'server-request' : options.dialogue?.cancelScope || null, notice: busy === false ? '' : state.chat.notice });
  }
  async function refreshProxyStatus() {
    if (!options.dialogue?.status) return;
    const current = ++proxySequence;
    try {
      const proxy = await options.dialogue.status();
      if (!destroyed && current === proxySequence) setProxyStatus(proxy);
    } catch { if (!destroyed && current === proxySequence) setProxyStatus({ available: false, version: null }); }
  }
  function openChat() { setChat({ open: true, unreadCount: 0 }); void refreshProxyStatus(); }
  function closeChat() { setChat({ open: false }); }
  function setAgentSource(source) {
    if (!['langflow', 'codex'].includes(source) || state.chat.busy) return false;
    revisions.agentSource = (revisions.agentSource || 0) + 1;
    // A new source has its own session/history; never relabel an earlier answer.
    if (source !== state.chat.source) options.dialogue?.resetSession?.();
    setChat({ source, messages: source === state.chat.source ? state.chat.messages : [], unreadCount: source === state.chat.source ? state.chat.unreadCount : 0, error: '' }); void persist('agentSource'); return true;
  }
  async function sendChat(question) {
    const text = typeof question === 'string' ? question.trim() : '';
    if (!text || state.chat.busy || !options.dialogue || destroyed) return false;
    if (text.length > 8000) { setChat({ error: 'Вопрос слишком длинный: максимум 8000 символов.' }); return false; }
    if (state.chat.proxy.busy === true) { setChat({ error: '', notice: 'Apollo ещё обрабатывает предыдущий запрос. Вопрос сохранён — отправь его, когда агент освободится.' }); return false; }
    // Sending consumes the chosen source even if its reply finishes before preference loading.
    revisions.agentSource = (revisions.agentSource || 0) + 1;
    const requestId = `design-check-chat-${++sequence}`, source = state.chat.source;
    const dialogueLibrary=['iOS','Android'].includes(state.settings.pickerLabel)?'abm':'ab';
    const abort = new AbortController(); activeChat = { requestId, abort, contextKey: state.contextKey, serverBusyObserved: false };
    const history = state.chat.messages.filter(entry => ['user', 'assistant'].includes(entry.role)&& (dialogueLibrary!=='abm'||entry.dialogueLibrary!=='ab')).slice(dialogueLibrary==='abm'?-30:-12)
      .map(entry => ({ role: entry.role, text: entry.text.trim().slice(0, 8000) }));
    let dispatched = false, tracked = null, trackedStatus = 'failed';
    let facts = { outcome: 'error', answer_id: null, unanswered: [], sources: [], sources_complete: true };
    try { tracked = options.onChatOperation?.(state.settings.pickerLabel, text); } catch (_) {}
    setChat({ busy: true, error: '', notice: '' });
    try {
      if (options.beforeOperation) {
        const ready = await prepareOperation();
        if (destroyed || activeChat?.requestId !== requestId || activeChat.contextKey !== state.contextKey) return false;
        if (!ready) { activeChat = null; setChat({ busy: false }); return false; }
      }
      if (options.dialogue.status) {
        const proxy = await options.dialogue.status({ signal: abort.signal });
        if (destroyed || activeChat?.requestId !== requestId || activeChat.contextKey !== state.contextKey) return false;
        setProxyStatus(proxy);
        if (proxy.busy === true) throw Object.assign(new Error('Apollo ещё обрабатывает предыдущий запрос. Вопрос сохранён — отправь его, когда агент освободится.'), { code: 'APOLLO_AGENT_BUSY' });
        if (proxy.available === false) throw new Error('Нет связи с Apollo Proxy. Проверь подключение и повтори отправку.');
      }
      dispatched = true;
      setChat({ messages: state.chat.messages.concat({ role: 'user', text, requestId, source, dialogueLibrary }) });
      const response = await options.dialogue.send({ requestId, source, question: text, dialogue: history,
        dialoguePlatform: state.settings.pickerLabel,
        context: null, signal: abort.signal });
      if (destroyed || activeChat?.requestId !== requestId || activeChat.contextKey !== state.contextKey) { trackedStatus='cancelled';return true; }
      if (response?.source !== undefined && response.source !== source) throw new Error('Источник ответа агента не совпал с запросом.');
      if (typeof response?.text !== 'string' || !response.text.trim()) throw Object.assign(new TypeError('Агент вернул пустой ответ.'), { code: 'APOLLO_EMPTY_ANSWER' });
      trackedStatus='completed';activeChat = null;
      // A returned text is an answer, but does not prove a structured search outcome.
      facts = Object.assign({}, facts, askSources(response.text), { outcome: 'unknown', answer_id: tracked?.id || null, answer_text: response.text });
      if (tracked) chatOperations.set(requestId, tracked);
      setChat({ busy: false, unreadCount: state.chat.open ? 0 : state.chat.unreadCount + 1, messages: state.chat.messages.concat({ role: 'assistant', text: response.text, requestId, source: response.source || source, returnedSource: response.returnedSource === undefined ? response.source ?? null : response.returnedSource, provider: response.provider ?? null, dialogueLibrary: response.dialogueLibrary || dialogueLibrary, knowledgeRelease: response.knowledgeRelease ?? null, answerBlocks: response.answerBlocks, answerSources: response.answerSources }) });
    } catch (error) {
      facts.outcome = error.code === 'APOLLO_AGENT_BUSY' ? 'busy' : error.code === 'APOLLO_EMPTY_ANSWER' ? 'empty' : error.name === 'TimeoutError' || error.code === 'ETIMEDOUT' ? 'timeout' : 'error';
      if (!destroyed && activeChat?.requestId === requestId) {
        activeChat = null;
        if (error.code === 'APOLLO_AGENT_BUSY') {
          setProxyStatus(Object.assign({}, state.chat.proxy, { busy: true }));
          setChat({ busy: false, error: '', notice: error.message,
            messages: state.chat.messages.filter(entry => entry.requestId !== requestId) });
          return false;
        }
        setChat({ busy: false, error: error.message || 'Агент недоступен.' });
        if (!dispatched) return false;
      }
    } finally { if (abort.signal.aborted) facts.outcome = 'cancelled'; try { tracked?.finish(abort.signal.aborted?'cancelled':trackedStatus, facts); } catch (_) {} }
    return dispatched;
  }
  function cancelChat() {
    if (!activeChat) return false;
    const pending = activeChat; activeChat = null; pending.abort.abort();
    if (options.dialogue?.status) setProxyStatus(Object.assign({}, state.chat.proxy, { busy: true, cancelScope: state.chat.cancelScope }));
    setChat({ busy: false, error: state.chat.cancelScope === 'server-request' ? '' : 'Ожидание ответа остановлено. Запрос на сервере может продолжаться.', notice: state.chat.cancelScope === 'server-request' ? 'Останавливаем ответ. Другие задачи продолжат работу.' : '' }); void refreshProxyStatus(); return true;
  }
  function setContext(key) {
    if (key === state.contextKey) return;
    if (activeChat) { activeChat.abort.abort(); activeChat = null; }
    options.dialogue?.resetSession?.(); chatOperations.clear();
    emit({ contextKey: key, chat: Object.assign({}, state.chat, { busy: false, messages: [], error: '', notice: '', unreadCount: 0 }) });
  }
  async function readChatSource(token, input) {
    if (!options.dialogue?.readSource) throw new Error('Для чтения источника обнови Apollo и Proxy.');
    return options.dialogue.readSource(token, input);
  }
  return { getState: () => state, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    getVisibleTabs, getTabItems, setV3AuditState, restorePreferences, updateSetting, selectTab, setView, setMode, setGenerationAvailable, setAudit, setTabData, setDocumentAudit, setDocumentPageAvailable, beginContractAudit, startDocumentAudit, stopAudit,acceptAuditCancelled,recordAuditFailure, setDocumentActions:value=>emit({documentActions:value}),setDocumentAction:value=>emit({documentAction:value}),actOnDocumentFinding:(findingId,targetId,actionId)=>options.onDocumentAction?.(findingId,targetId,actionId),hasDocumentAuditPort: () => Boolean(options.onDocumentAudit), focusDocumentFinding: (findingId, targetId) => options.onDocumentFocus?.(findingId, targetId), acceptAuditResult, acceptAuditError,
    setAuditProgress: (requestId,message)=>{if(activeAudit===requestId)emit({auditProgress:message});}, setAuditStale: ()=>emit({auditStale:true}),
    setAuditReady: ready => emit({ auditReady: ready === true && Boolean(options.onAudit) }), startAudit,
    invalidateAudit, openChat, closeChat, setAgentSource, sendChat, cancelChat, setContext, readChatSource, refreshProxyStatus, setProxyStatus,
    rateAnswer(requestId, reaction) {
      const message = state.chat.messages.find(entry => entry.requestId === requestId && entry.role === 'assistant');
      if (!message || message.reaction || !['up','down'].includes(reaction)) return false;
      const tracked = chatOperations.get(requestId);
      try { if (tracked?.feedback && tracked.feedback(reaction) === false) return false; } catch (_) { return false; }
      setChat({ messages: state.chat.messages.map(entry => entry === message ? Object.assign({}, entry, { reaction }) : entry) });
      return true;
    },
    recordAnswerAction(requestId, kind, url = null) {
      const tracked = chatOperations.get(requestId);
      if (!tracked || !state.chat.messages.some(entry => entry.requestId === requestId && entry.role === 'assistant')) return false;
      try { return tracked.action?.(kind, url) === true; } catch (_) { return false; }
    },
    flushPreferences: () => saveQueue, getSettingCapabilities: () => settingCapabilities,
    hasAuditPort: () => Boolean(options.onAudit), hasCapturePort: () => Boolean(options.onCaptureExample),
    captureExample: value => options.onCaptureExample?.(value),
    destroy() { destroyed = true; ++loadSequence; activeChat?.abort.abort(); activeChat = null; activeAudit = null; listeners.clear(); chatOperations.clear(); } };
}
module.exports = { createDesignCheckController, askSources };
