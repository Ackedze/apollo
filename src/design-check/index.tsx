import {AlfaHubKeys, StatisticsDiagnostics} from '../product-statistics/StatisticsConnection';
import {SkillCheckGate} from '../skills/shared/SkillCheckGate';
import {AuditToast} from './AuditToast';
import {Button} from './v3/ui-app/components/Button';
import {V3Findings} from '../v3-audit/V3Findings';
import {TextAudit} from '../v3-audit/TextAudit';
import {TaskPassportSkill} from '../skills/task-passport/TaskPassportSkill';
import {TextReviewerSkill} from '../skills/text-reviewer/TextReviewerSkill';
const {buildV3Groups,emptyGroupStatus}=require('../v3-audit/ui-model');
import { DocumentAuditCards, documentCheckForTab } from "./DocumentAudit";
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal, flushSync } from 'react-dom';
import { TopSection } from "./v3/ui-app/components/TopSection";
import { tabDefinitions } from "./v3/config/tabs";
import { createDesignCheckController } from "./controller";
import { createExistingDialoguePort } from "./dialogue-port";
import { MarkdownMessage } from "./MarkdownMessage";
import { AssistantAnswer } from "./AssistantAnswer";
import "./v3/shell.css";
import "./integration.css";
import "./new-shell.css";
import { AuditOverview } from "./AuditOverview";
import { buildResultGroups } from "./result-groups";
import assets from "./assets";
import skillSharedAssets from "../skills/shared/assets.json";
import {SkillsPanel} from "../skills/layer-names/SkillsPanel";
import {SkillStage} from '../skills/shared/SkillStage';
import {SkillDialog,Presence} from '../skills/shared/SkillDialog';
import {GlassurSkill} from '../skills/glassur/GlassurSkill';
import {ReglyphSkill} from "../skills/reglyph/ReglyphSkill";
import { ProgressBarPilot } from './ProgressBarPilot';
const { createProgressBarClient } = require('./progressbar-client');
declare const __APOLLO_PROGRESSBAR_PILOT__: boolean;
declare const __APOLLO_PROGRESSBAR_PILOT_ENDPOINT__: string;
const skillIcons = require("../skills/layer-names/assets");
const textToolTitle = 'Проверка текстов';
type Controller = ReturnType<typeof createDesignCheckController>;
type DataOptions = { productStatisticsClient?: any; resizeWindow?: (compact: boolean) => Promise<void>; v3Client?:any; patternAuditClient?: any; taskPassportClient?: any; textReviewerClient?: React.ComponentProps<typeof TextReviewerSkill>['client']; figmaAuditClient?: any; skillsClient?: any; reglyphClient?: any; glassurClient?:any; statisticsClient?: any; auditStatisticsClient?: any; readContractData?: () => Promise<import('./ContractDataModal').ContractData> };
type Slots = { setup?: HTMLElement; audit?: HTMLElement; auditDiagnostics?: HTMLElement; generation?: HTMLElement; patterns?: HTMLElement; texts?: HTMLElement };
const readReasonLabels:Record<string,string>={'access-denied':'нет доступа','not-found-or-unpublished':'не найден или не опубликован',network:'ошибка соединения',timeout:'таймаут','invalid-response':'некорректный ответ',unavailable:'источник недоступен',cancelled:'чтение отменено',unknown:'причина не определена'};

/** Existing v4 nodes keep their identities, listeners, report/export and generation controls. */
function ExistingSlot({ node, expand = false }: { node?: HTMLElement; expand?: boolean }) {
  const holder = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!node || !holder.current) return;
    const originalParent = node.parentNode, nextSibling = node.nextSibling;
    holder.current.appendChild(node);
    if (expand && node instanceof HTMLDetailsElement) node.open = true;
    return () => {
      if (originalParent) originalParent.insertBefore(node, nextSibling?.parentNode === originalParent ? nextSibling : null);
      else node.remove();
    };
  }, [node, expand]);
  return <div ref={holder} className="design-check-slot" />;
}

function Chat({ controller, restoreFocus }: { controller: Controller; restoreFocus: React.RefObject<HTMLButtonElement | null> }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getState), chat = state.chat;
  const panel = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null);
  const conversation = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState('');
  const draftRevision = useRef(0);
  useLayoutEffect(() => {
    if (!chat.open || !input.current) return;
    input.current.style.height = 'auto';
    input.current.style.height = Math.max(48, Math.min(144, input.current.scrollHeight)) + 'px';
  }, [chat.open, draft]);
  useEffect(() => {
    if (!chat.open) return;
    (input.current?.disabled ? panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)') : input.current)?.focus();
    function leaveChat(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const visibleDialog = Array.from(document.querySelectorAll('[role="dialog"]')).some(dialog =>
        dialog.getClientRects().length > 0 && getComputedStyle(dialog).visibility !== 'hidden');
      if (visibleDialog) return;
      event.preventDefault(); controller.closeChat(); restoreFocus.current?.focus();
    }
    document.addEventListener('keydown', leaveChat);
    return () => document.removeEventListener('keydown', leaveChat);
  }, [chat.open, controller, restoreFocus]);
  useEffect(() => { if (conversation.current) conversation.current.scrollTop = conversation.current.scrollHeight; }, [chat.messages, chat.busy, chat.error]);
  useEffect(() => {
    if (!chat.open && chat.proxy.busy !== true && !chat.busy) return;
    const timer = window.setInterval(() => { void controller.refreshProxyStatus(); }, 3000);
    return () => window.clearInterval(timer);
  }, [chat.open, chat.busy, chat.proxy.busy, controller]);
  const connected = chat.transport === 'configured';
  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (chat.busy) { controller.cancelChat(); return; }
    if (controller.getState().chat.busy) return;
    if (!draft.trim() || draft.length > 8000 || !connected) return;
    if (chat.proxy.busy === true) return;
    const submitted = draft, revision = draftRevision.current;
    setDraft('');
    void controller.sendChat(submitted).then(accepted => {
      if (!accepted && draftRevision.current === revision) setDraft(current => current || submitted);
    });
  }
  if (!chat.open) return null;
  return <section id="apollo-chat-screen" className="design-check-chat-screen" role="region" aria-label="Чат с Apollo">
    <div className="agent-chat-panel" ref={panel}>
      <div className="design-check-chat-header">
        <div className="design-check-chat-controls" role="group" aria-label="Параметры чата">
          <span className={`agent-proxy-version${chat.proxy.available !== true ? ' unavailable' : ''}`}>
            {chat.proxy.available === null ? 'Подключение не проверено' : chat.proxy.available ? `Proxy${chat.proxy.version ? ' v' + chat.proxy.version : ' подключён'}` : 'Proxy недоступен'}
          </span>

        </div>
      </div>
      <section className="agent-conversation" ref={conversation} aria-label="История диалога" aria-live="polite">
        <div className="agent-conversation-inner">
          {!chat.messages.length && <div className="design-check-chat-empty">
            <h2>Чат с Apollo</h2><p>{connected ? 'Задайте вопрос о компонентах и паттернах.' : 'Чат ещё не подключён к плагину.'}</p>
            <p className="design-check-muted">Вопрос по базе знаний. Снимок макета и результат проверки сюда не передаются.</p>
          </div>}
          {chat.messages.map((message, index) => <article key={`${message.requestId}-${message.role}-${index}`} className={`message-card ${message.role}`}>
            {message.role === 'user' ? <div className="user-msg"><div className="user-msg__stack"><div className="user-msg__line"><div className="user-msg__container"><MarkdownMessage text={message.text} /></div></div></div></div>
              : <div className="assistant-msg"><div className="assistant-msg__container"><div className="assistant-copy"><AssistantAnswer text={message.text} blocks={message.answerBlocks} provenance={message.dialogueLibrary === 'abm' ? null : <p className="design-check-provenance">Агент: {message.provider === 'alfagen' ? 'AlfaGen' : message.provider === 'claude' ? 'Claude' : message.provider === 'codex' ? 'Codex' : 'не указан прокси'} · база знаний: {message.knowledgeRelease == null ? 'версия не возвращена' : typeof message.knowledgeRelease === 'string' ? message.knowledgeRelease : JSON.stringify(message.knowledgeRelease)}. Ответ не меняет результат проверки по контракту.</p>} /></div></div></div>}
          </article>)}
          {chat.busy && <div className="assistant-actions loading" role="status"><span className="spinner" aria-hidden="true" /><span>Apollo думает</span></div>}
          {!chat.busy && (chat.proxy.busy === true || chat.notice) && <p className="apollo-chat-waiting" role="status">{chat.notice || 'Apollo ещё обрабатывает запрос. Новый вопрос можно отправить, когда агент освободится.'}</p>}
          {chat.error && <p className="design-check-error" role="alert">{chat.error}</p>}
        </div>
      </section>
      <form className="agent-composer" onSubmit={submit}>
        <div className="apollo-message-field">
        <textarea className="agent-composer-input" ref={input} rows={1} aria-label="Вопрос Apollo" placeholder="Задайте вопрос" disabled={!connected || chat.busy}
          value={draft} maxLength={8000} onChange={event => { draftRevision.current++; setDraft(event.target.value); }} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
        <button className={`agent-input-addon${chat.busy ? ' is-stop' : ''}`} type="submit" disabled={!connected || (!chat.busy && (!draft.trim() || chat.proxy.busy === true))}
          aria-label={chat.busy ? chat.cancelScope === 'server-request' ? 'Остановить ответ' : 'Остановить ожидание ответа' : 'Отправить вопрос'} title={chat.busy ? chat.cancelScope === 'server-request' ? 'Остановить ответ в чате. Другие задачи продолжат работу.' : 'Остановить ожидание. Серверный запрос может продолжаться.' : chat.proxy.busy === true ? 'Apollo ещё обрабатывает запрос' : 'Отправить вопрос'}>
          {chat.busy ? <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
            : <img src={assets.sendCircle} alt="" />}
        </button>
        </div>
      </form>
    </div>
  </section>;
}


function AuditResultsDialog({title, onClose, toast, categories, children}: {
  title?: string; onClose: () => void; toast: React.ReactNode; categories: React.ReactNode; children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll:true});
    };
  }, []);
  return createPortal(<dialog ref={ref} className="apollo-skill-dialog apollo-audit-results-dialog apollo-new"
    aria-labelledby="apollo-audit-result-title" onCancel={event => {
      if (event.target === event.currentTarget) { event.preventDefault(); onClose(); }
    }}>
    <header className="apollo-audit-results-header">
      <h2 id="apollo-audit-result-title">{title}</h2>
      <button className="apollo-audit-results-close" type="button" aria-label="Закрыть результаты проверки" onClick={onClose}>
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m4 4 12 12M16 4 4 16" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
      </button>
      {categories && <nav className="apollo-categories" aria-label="Категории проверки">{categories}</nav>}
    </header>
    {children}
    {toast}
  </dialog>, document.body);
}

function WindowSizeButton({resizeWindow}: {resizeWindow: (compact: boolean) => Promise<void>}) {
  const [compact, setCompact] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  async function toggleSize() {
    if (pending) return;
    const nextCompact = !compact;
    setPending(true);
    setError(false);
    try {
      await resizeWindow(nextCompact);
      setCompact(nextCompact);
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }
  return <div className="apollo-window-resize">
    <Button label={compact ? "Вернуть обычный размер Apollo" : "Уменьшить окно Apollo"}
      title={compact ? "Вернуть 800 px" : "Уменьшить до 600 px"} type="secondary" singleIcon
      icon={<span className="apollo-nav-icon" aria-hidden="true"
        style={{maskImage: `url(${compact ? assets.expandWindow : assets.shrinkWindow})`}} />}
      disabled={pending} onPress={() => void toggleSize()} />
    {error && <AuditToast message="Не удалось изменить размер окна Apollo." error />}
  </div>;
}

function DesignCheckShell({ controller, slots, dataOptions }: { controller: Controller; slots: Slots; dataOptions: DataOptions }) {
  const [progressBarClient] = useState(() => typeof __APOLLO_PROGRESSBAR_PILOT__ !== 'undefined' && __APOLLO_PROGRESSBAR_PILOT__
    ? createProgressBarClient({ send: (value: any) => window.parent.postMessage({ pluginMessage: value }, '*'), request: (url: string, options: RequestInit) => fetch(url, options),
      getContext:()=>{const s=controller.getState().settings;return {basis:'audit-settings',channel:s.channelId==='b2b'?'ab':s.channelId?'other':null,platform:({Desktop:'desktop',MobileWeb:'mobile-web',iOS:'ios',Android:'android'} as Record<string,string>)[s.pickerLabel]||null};},
      onOperation:(kind:string)=>dataOptions.statisticsClient?.begin(kind),onOutcome:(value:any)=>dataOptions.auditStatisticsClient?.record(value),endpoint: __APOLLO_PROGRESSBAR_PILOT_ENDPOINT__ }) : null);
  useEffect(() => {
    if (!progressBarClient) return;
    const receive = (event: MessageEvent) => {
      // Figma can deliver replies from an outer editor frame, as in the main UI bridge.
      let ancestor = window.parent;
      while (event.source !== ancestor && ancestor !== ancestor.parent) ancestor = ancestor.parent;
      if (event.source === ancestor) progressBarClient.accept(event.data?.pluginMessage);
    };
    window.addEventListener('message', receive);
    const unsubscribeContext = controller.subscribe(()=>progressBarClient.invalidateContext());
    return () => { unsubscribeContext(); window.removeEventListener('message', receive); progressBarClient.close(); };
  }, [progressBarClient, controller]);
  const state = useSyncExternalStore(controller.subscribe, controller.getState), settings = state.settings;
  const launcher = useRef<HTMLButtonElement>(null);
  const [textToolOpen, setTextToolOpen] = useState(false);
  const [textCloseConfirmation,setTextCloseConfirmation] = useState(false);
  const textStayButton = useRef<HTMLButtonElement>(null);
  const textToolCard = useRef<HTMLButtonElement>(null);
  const textToolDialog = useRef<HTMLDialogElement>(null);
  const textRunScope = useRef('');
  const activeScreen = state.chat.open ? 'chat' : state.mode;
  const showTextTool = activeScreen === 'skills' && textToolOpen;
  useLayoutEffect(() => {
    if (!showTextTool) return;
    const dialog = textToolDialog.current, opener = textToolCard.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
      opener?.focus({preventScroll:true});
    };
  }, [showTextTool]);
  const showAudit = activeScreen === 'check' || showTextTool;
  const documentAction = state.documentPageAvailable && controller.hasDocumentAuditPort();
  const actionBusy = state.documentAction.busy || state.auditBusy || ['loading','cancelling'].includes(state.documentAudit.status);
  const [alfaHubOpen,setAlfaHubOpen]=useState(false);
  const [statisticsOpen,setStatisticsOpen]=useState(false);
  const [settingsHost, setSettingsHost] = useState<HTMLDivElement | null>(null);
  const [platformHost, setPlatformHost] = useState<HTMLDivElement | null>(null);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [scope, setScope] = useState('');
  const [checkedScope, setCheckedScope] = useState('');
  const pendingScope = useRef<{ name: string; audit: unknown; native: unknown; v3?:string|null } | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [reglyphOpenRequest,setReglyphOpenRequest]=useState(0);
  const [glassurOpenRequest,setGlassurOpenRequest]=useState(0);
  function selectedScopeName() {
    const selection = document.getElementById('selection');
    if (selection?.dataset.validSelection === 'false') return '';
    const name = selection?.textContent?.trim() || '';
    if (selection?.dataset.validSelection === 'true') return name || 'Выбранная область';
    return name === 'Выделите область или слои с компонентами' ? '' : name;
  }
  useEffect(() => {
    const selection = document.getElementById('selection');
    if (!selection) return;
    const updateScope = () => {
      setScope(selectedScopeName());
    };
    updateScope();
    const observer = new MutationObserver(updateScope);
    observer.observe(selection, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['data-valid-selection'] });
    return () => observer.disconnect();
  }, [controller]);
  useEffect(() => { void controller.refreshProxyStatus(); }, [controller]);
  useEffect(() => {
    const pending = pendingScope.current;
    if (!pending) return;
    if(state.v3Audit&&!state.v3Audit.busy&&state.v3Audit.runId!==pending.v3&&!state.v3Audit.stale){setCheckedScope(pending.name);pendingScope.current=null;return;}
    if (!state.auditBusy && !['loading','cancelling'].includes(state.documentAudit.status) && ((state.audit && state.audit !== pending.audit && !state.auditStale) || (state.documentAudit.status === 'available' && state.documentAudit.result && state.documentAudit.result !== pending.native))) {
      setCheckedScope(pending.name); pendingScope.current = null;
    } else if (state.auditError || ['stale', 'error'].includes(state.documentAudit.status) && state.documentAudit.error) {
      pendingScope.current = null;
    }
  }, [state.audit, state.auditBusy, state.auditStale, state.auditError, state.documentAudit.status, state.documentAudit.result, state.documentAudit.error,state.v3Audit]);
  const capabilities = controller.getSettingCapabilities();
  const v3=state.v3Audit;
  const checkingTexts=!!v3?.busy&&v3.kind==='texts';
  useEffect(()=>{if(textCloseConfirmation)textStayButton.current?.focus({preventScroll:true});},[textCloseConfirmation]);
  function startTextAudit() {
    if (!scope || !textToolOpen) return;
    setTextCloseConfirmation(false);
    textRunScope.current = scope;
    void controller.startAudit('texts');
  }
  function closeTextTool() {
    if(checkingTexts){setTextCloseConfirmation(true);return;}
    setTextCloseConfirmation(false);
    setTextToolOpen(false);
  }
  function finishTextTool() {
    if(checkingTexts)controller.stopAudit();
    setTextCloseConfirmation(false);
    setTextToolOpen(false);
  }
  const redesignedDesign = !!v3 && activeScreen === 'check';
  const resultsOpen = redesignedDesign && !!groupId;
  const summary = v3
    ? buildV3Groups(v3.result, { ...settings, hideCustomizations: true }, v3)
    : buildResultGroups(state, controller.getVisibleTabs(), controller.getTabItems);
  const acceptedSelection=v3?.result?.report?.scan?.selection||[];
  const acceptedScope=acceptedSelection.length===1?acceptedSelection[0].name:acceptedSelection.length?`Выбрано областей: ${acceptedSelection.length}`:checkedScope||'Проверенная область';
  const selectedGroup = summary.groups.find((group: any) => group.id === groupId);
  const categories = groupId === 'base' ? (v3 ? summary.baseCategories : summary.theme ? [summary.theme] : []) : selectedGroup?.categories || [];
  const primaryIds = new Set(['changes','deprecated','update','detached','local','customStyles','deprecatedStyles','detachedStyles','localStyles','themization']);
  const primaryCategories = groupId === 'base' && !v3 ? [] : categories.filter((category: any) => v3 ? category.count > 0 : primaryIds.has(category.id));
  const selectableCategories = v3 ? primaryCategories : categories;
  const activeCategoryId = categoryId && selectableCategories.some((category: any) => category.id === categoryId)
    ? categoryId : v3 ? selectableCategories[0]?.id : state.selectedTab;
  const activeFindingCategory = categories.find((category: any) => category.id === activeCategoryId);
  const emptyStatus = v3?.result && groupId && !activeFindingCategory ? emptyGroupStatus(groupId,summary,v3) : null;
  const nativeCheck = documentCheckForTab(state.documentAudit, activeCategoryId);
  const activeTab = tabDefinitions.find(tab => tab.id === activeCategoryId), data = state.tabs[activeCategoryId || ''];
  const apply = (key: keyof typeof settings, value: unknown) => controller.updateSetting(key, value);
  function openGroup(group: any) {
    setGroupId(group.id); setCategoryId(null);
    if (group.id === 'patterns') { controller.setView('report'); return; }
    const firstFinding = group.categories.find((category: any) => category.count > 0);
    const first = v3 ? firstFinding : firstFinding || group.categories.find((category: any) => category.connected) || group.categories[0];
    if (first) {setCategoryId(first.id);controller.selectTab(first.id);}
  }
  function closeResults() {
    setGroupId(null);
    setCategoryId(null);
    controller.setView('audit');
  }
  function showDesign() { controller.setMode('check'); closeResults(); }
  function categoryButtons(list: any[]) {
    return list.map(category => <button key={category.id} type="button" aria-pressed={activeCategoryId === category.id}
      aria-label={category.count > 0 ? `${category.title} · ${category.count}` : category.title}
      onClick={() => { setCategoryId(category.id); controller.setView('audit'); controller.selectTab(category.id); }}>
      <span>{category.title}</span>{category.count > 0 && <span className="apollo-chip-count">{category.count}</span>}
    </button>);
  }
  const proxyError = state.auditError.startsWith('ApolloProxyControl:') ? state.auditError : '';
  const contextChanged = /^(Страница изменилась\.|Настройки или исходные данные изменились\.|Результат проверки документа устарел\.)/.test(state.documentAudit.error);
  const progress = state.auditStopping ? 'Останавливаем проверку…'
    : state.documentAction.busy ? state.documentAction.message || 'Перепроверяем область…'
    : (state.auditBusy ? state.auditProgress || state.documentAudit.progress : state.documentAudit.progress || state.auditProgress) || 'Проверяем область…';
  const failures=(state.auditFailures||[]).concat(state.documentAudit.failures||[]);
  const toastError=state.auditError&&!proxyError?state.auditError:state.documentAudit.error&&!contextChanged?state.documentAudit.error:state.documentAction.status==='error'?state.documentAction.message:'';
  const designGroupOpen=activeScreen==='check'&&!!groupId;
  const toastStop=designGroupOpen&&v3?.busy;
  const toastMessage=toastError||state.documentAction.message||state.auditNotice||(designGroupOpen&&actionBusy?progress:designGroupOpen&&summary.stale&&emptyStatus!=='resolved'?`Показаны результаты проверки ${acceptedScope}`:'');
  const toastKey=(v3?.runId||'')+':'+(v3?.attempts?.components?.requestId||'')+':'+toastMessage;
  const failureHistory=<>{failures.length>0&&<details className="design-check-note"><summary>Диагностика проверки · {failures.length}</summary><p>История сбоев чтения и перепроверки, включая предыдущие попытки. Итоговое покрытие указано в результатах.</p><ul>{failures.map(f=><li key={f.errorId}>{f.code} · {f.stage} · {f.requestId}{f.read&&<> · {f.read.operation} · {readReasonLabels[f.read.sourceReason]||'причина не определена'}{f.read.sourceCode&&<> ({f.read.sourceCode})</>}{(f.resourceId||f.nodeId)&&<> · <span title={f.resourceId||f.nodeId}>{(f.resourceId||f.nodeId).slice(0,40)}{(f.resourceId||f.nodeId).length>40?'…':''}</span></>}</>}</li>)}</ul></details>}</>;
  const toast = toastMessage && <AuditToast inline={showTextTool || resultsOpen} key={toastKey} message={toastMessage} error={!!toastError} persistent={toastStop&&!toastError}>
    {toastStop && <Button label="Остановить" type="secondary" size="compact" disabled={v3.stopping} onPress={()=>dataOptions.v3Client.stop()}/>}
  </AuditToast>;
  const compatibility = state.chat.proxy.compatibility;
  const compatibilityNotice = activeScreen !== 'check' && compatibility && compatibility.state !== 'compatible' &&
    <section className="apollo-compatibility design-check-note" role="status" aria-label="Совместимость Apollo">
      <p>{compatibility.message}</p>
      <button type="button" onClick={() => { void controller.refreshProxyStatus(); }}>Проверить снова</button>
    </section>;
  function startDesignAudit() {
    if (actionBusy) { controller.stopAudit(); return; }
    pendingScope.current = { name: selectedScopeName(), audit: state.audit, native: state.documentAudit.result, v3:state.v3Audit?.runId };
    void (v3 ? controller.startAudit('components') : documentAction ? controller.startDocumentAudit() : controller.startAudit());
  }
  const actionLabel = state.documentAction.status==='refreshing' ? 'Перепроверяем'
    : state.documentAction.busy ? 'Выполняем' : state.auditStopping ? 'Останавливаем'
    : actionBusy ? 'Остановить' : redesignedDesign && summary.total !== null ? 'Новая проверка' : 'Проверить';
  const actionDisabled = state.documentAction.busy || state.auditStopping || !actionBusy && (!state.auditReady || !scope);
  const auditFooter = <footer className="apollo-audit-footer" aria-label="Запуск проверки" hidden={redesignedDesign || showTextTool || !showAudit || activeScreen==='check'&&['styles','components','base'].includes(groupId||'')}>
      <TopSection onAlfaHubOpen={dataOptions.productStatisticsClient?()=>setAlfaHubOpen(true):undefined} onStatisticsOpen={dataOptions.productStatisticsClient?()=>setStatisticsOpen(true):undefined} title="Apollo" settingsHost={settingsHost} settingsLogo={assets.logo} platformHost={platformHost} readContractData={dataOptions.readContractData} proxy={state.chat.proxy} proxyError={proxyError} settingsMessage={state.preferenceError || state.settingsNotice} onProxyRefresh={controller.refreshProxyStatus} auditControlsVisible={showAudit&&!redesignedDesign} pageTypeInSettings={redesignedDesign} overlayScope={`${state.mode}:${state.chat.open}:${showTextTool}:${actionBusy}`} pageTypeId={settings.pageTypeId} channelId={settings.channelId} pickerLabel={settings.pickerLabel}
      actionLabel={ state.documentAction.status==='refreshing' ? 'Перепроверяем' : state.documentAction.busy ? 'Выполняем' : state.auditStopping ? 'Останавливаем' : actionBusy ? 'Остановить' : 'Проверить'} actionDisabled={showTextTool&&(!v3||!scope) || state.documentAction.busy || state.auditStopping || !actionBusy&&(!state.auditReady || activeScreen==='check'&&!scope)}
      actionLoading={activeScreen === 'check' && state.documentAction.busy} actionType={activeScreen === 'check' && state.documentAction.busy ? 'secondary' : 'primary'} compact={false}
      shellAuditEnabled={settings.shellAuditEnabled} connectCatalogs={v3?true:settings.connectCatalogs} showExpectedCustomizations={settings.showExpectedCustomizations}
      hideCustomizations={settings.hideCustomizations} experimentalContractV2Enabled={settings.experimentalContractV2Enabled}
      controlAvailability={{ pageTypeId: !actionBusy, channelId: !actionBusy, pickerLabel: !actionBusy && !state.chat.busy && state.chat.proxy.busy !== true, compact: false,
        showExpectedCustomizations: capabilities.showExpectedCustomizations === true, hideCustomizations: true, shellAuditEnabled: capabilities.shellAuditEnabled === true, connectCatalogs: !v3&&!actionBusy,
        experimentalContractV2Enabled: capabilities.experimentalContractV2Enabled === true, captureExample: controller.hasCapturePort() }}
      onActionPress={() => {
        if (!showAudit) return;
        if (showTextTool) {
          if (actionBusy) controller.stopAudit();
          else startTextAudit();
          return;
        }
        startDesignAudit();
      }} onToggleCompact={() => apply('compact', !settings.compact)}
      onPageTypeChange={value => apply('pageTypeId', value)} onChannelChange={value => apply('channelId', value)}
      onPickerChange={value => apply('pickerLabel', value)} onShellAuditToggle={() => apply('shellAuditEnabled', !settings.shellAuditEnabled)}
      onConnectCatalogsToggle={() => apply('connectCatalogs', !settings.connectCatalogs)}
      onShowExpectedToggle={() => apply('showExpectedCustomizations', !settings.showExpectedCustomizations)}
      onHideCustomizationsToggle={() => apply('hideCustomizations', !settings.hideCustomizations)}
      onExperimentalContractV2Toggle={() => apply('experimentalContractV2Enabled', !settings.experimentalContractV2Enabled)}
      onExampleCapture={controller.captureExample} />
  </footer>;
  const v3Findings = v3 && (emptyStatus
    ? <SkillStage idle success={!actionBusy&&(emptyStatus==='clear'||emptyStatus==='resolved')}
        message={actionBusy?progress:emptyStatus==='stale'?"Нужно повторить проверку":emptyStatus==='incomplete'?"Проверка неполная":
          emptyStatus==='resolved'?"Все замечания устранены":"Всё в порядке"}
        description={!actionBusy&&emptyStatus==='clear'?"В этом разделе замечаний нет.":undefined}/>
    : <V3Findings onOpenLiquidGlass={dataOptions.glassurClient&&v3.resultSettings?.pickerLabel==='iOS'?()=>{
    if(dataOptions.glassurClient.openReview(v3.runId))setGlassurOpenRequest(value=>value+1);
  }:undefined} onOpenGlyph26={dataOptions.reglyphClient?()=>{
    dataOptions.reglyphClient.openReview(v3.runId);setReglyphOpenRequest(value=>value+1);
  }:undefined} category={activeFindingCategory} client={dataOptions.v3Client} runId={v3.runId} stale={v3.stale}
    staleActionIds={v3.staleActionIds} busy={actionBusy} mutationAvailable={v3.result?.mutationAvailable===true}/>);
  const groupTitle = groupId === 'base' ? 'База' : selectedGroup?.title;
  return <div className={`shell design-check-shell apollo-new${redesignedDesign ? " apollo-design-redesign" : ""}`} style={v3 && showAudit ? {width:'min(800px, var(--apollo-layout-width, 100vw))'} : undefined}>
    <header className="apollo-topbar">
      <div ref={setSettingsHost} className="apollo-logo-host" />
      <nav className="apollo-navigation" aria-label="Разделы Apollo">
        <button type="button" aria-label="Проверка" title="Дизайн" aria-pressed={activeScreen === 'check'} onClick={showDesign}>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m10 2.7 2.9 2.9L10 8.5 7.1 5.6 10 2.7Zm4.4 4.4 2.9 2.9-2.9 2.9-2.9-2.9 2.9-2.9Zm-8.8 0L8.5 10l-2.9 2.9L2.7 10l2.9-2.9Zm4.4 4.4 2.9 2.9-2.9 2.9-2.9-2.9 2.9-2.9Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/></svg><span className="apollo-nav-label" aria-hidden="true">Дизайн</span>
        </button>
        <button type="button" aria-label="Генерация" title="Генерация" aria-pressed={activeScreen === 'generation'}
          onClick={() => controller.setMode('generation')}><span className="apollo-nav-icon" aria-hidden="true" style={{maskImage: `url(${assets.generation})`, WebkitMaskImage: `url(${assets.generation})`}} /><span className="apollo-nav-label" aria-hidden="true">Генерация</span></button>
        <button ref={launcher} type="button" className="apollo-chat-launcher" aria-label="Открыть чат с Apollo" title="Спросить Apollo" aria-pressed={state.chat.open} aria-controls="apollo-chat-screen"
          onClick={() => controller.openChat()}><span className="apollo-nav-icon" aria-hidden="true" style={{maskImage: `url(${assets.chat})`, WebkitMaskImage: `url(${assets.chat})`}} /><span className="apollo-nav-label" aria-hidden="true">Спросить</span>
          {state.chat.unreadCount > 0 && <span className="design-check-chat-unread" role="status" aria-label={`Непрочитанных ответов: ${state.chat.unreadCount}`}>{state.chat.unreadCount > 9 ? '9+' : state.chat.unreadCount}</span>}
        </button>
        <button type="button" aria-label="Тулзы" title="Тулзы" aria-pressed={activeScreen === 'skills'} onClick={() => { closeTextTool(); controller.setMode('skills'); }}><span className="apollo-skill-nav-icon" aria-hidden="true"><span className="apollo-nav-icon" style={{maskImage:`url(${assets.tools})`,WebkitMaskImage:`url(${assets.tools})`}} /></span><span className="apollo-nav-label" aria-hidden="true">Тулзы</span></button>
      </nav>
      <div className="apollo-settings-host">
        <div ref={setPlatformHost} />
        {dataOptions.resizeWindow && <WindowSizeButton resizeWindow={dataOptions.resizeWindow} />}
      </div>
    </header>
    {alfaHubOpen&&<AlfaHubKeys client={dataOptions.productStatisticsClient} onClose={()=>{setAlfaHubOpen(false);settingsHost?.querySelector<HTMLButtonElement>('button')?.focus();}}/>}
    {dataOptions.productStatisticsClient&&<StatisticsDiagnostics client={dataOptions.productStatisticsClient} open={statisticsOpen} onClose={()=>{setStatisticsOpen(false);settingsHost?.querySelector<HTMLButtonElement>('button')?.focus();}}/>}
    <div className={`design-check-background${!showTextTool && compatibilityNotice ? ' has-compatibility-notice' : ''}`}>
      {!showTextTool && compatibilityNotice}
      <div className="design-check-content">
        <h1 className="design-check-sr-only">Apollo</h1>
        {activeScreen === 'check' && !resultsOpen && toast}
        <section className="design-check-check-screen" hidden={activeScreen !== 'check'} aria-label="Проверка макета">
          {groupId && !v3 && <div className="apollo-contextbar">
            <button className="apollo-back" type="button" onClick={closeResults} aria-label="Вернуться к обзору проверки">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="m10 5-7 7 7 7M3 12h18" /></svg>
              {groupId === 'base' ? 'База' : selectedGroup?.title}
            </button>
            {groupId !== 'icons' && primaryCategories.length > 0 && <nav className="apollo-categories" aria-label="Категории проверки">{categoryButtons(primaryCategories)}</nav>}
          </div>}
          {(!groupId || v3) && <AuditOverview progress={progress} summary={summary} busy={actionBusy}
            selectedScope={actionBusy ? pendingScope.current?.name ?? scope : scope}
            checkedScope={v3 ? acceptedScope : checkedScope} onOpen={openGroup} newNavigation={!!v3} resultId={v3?.runId}
            onBase={() => {
              if (v3) openGroup({id:'base',categories:summary.baseCategories});
              else { setGroupId('base'); setCategoryId(null); controller.setView('audit'); controller.selectTab('themization'); }
            }} />}
          {resultsOpen && <AuditResultsDialog title={groupTitle} onClose={closeResults} toast={toast}
            categories={groupId !== 'icons' && primaryCategories.length > 0 ? categoryButtons(primaryCategories) : null}>
            <main className="apollo-results" aria-label="Результаты проверки" key={activeCategoryId}>{v3Findings}</main>
          </AuditResultsDialog>}
          {groupId && !v3 && <main className="apollo-results" aria-label="Результаты проверки">
            {state.view === 'audit' && !v3 && <>
              <h2 className="design-check-sr-only">{groupId === 'base' ? 'База' : activeTab?.title || 'Результаты'}</h2>
              {!nativeCheck && (!data || data.status === 'not-connected') && <p className="placeholder">Проверка этой категории ещё не подключена.</p>}
              <div hidden={activeCategoryId !== 'changes'}><ExistingSlot node={slots.audit} /></div>
              {nativeCheck && <DocumentAuditCards check={nativeCheck} actionsEnabled={state.documentAudit.status === 'available' && !state.documentAction.busy}
                audit={state.auditStale ? null : state.audit}
                actionData={state.documentActions} staleFindingIds={state.documentAudit.staleFindingIds} mutationEnabled={!actionBusy}
                onAction={(findingId,targetId,actionId) => controller.actOnDocumentFinding(findingId,targetId,actionId)} tab={activeCategoryId}
                onFocus={(findingId,targetId) => controller.focusDocumentFinding(findingId,targetId)} />}
              {!slots.audit && data?.status !== 'not-connected' && controller.getTabItems(activeCategoryId).map((entry, index) =>
                <article className="design-check-preview-finding" key={entry.evaluationId || index}><strong>{entry.ruleId}</strong><p>{entry.classification}</p></article>)}
            </>}
            <section hidden={state.view !== 'report'} aria-label="Паттерны">
              <ExistingSlot node={slots.patterns} />{!slots.patterns && (progressBarClient ? <ProgressBarPilot client={progressBarClient} blocked={actionBusy} /> : <p className="placeholder">Проверка паттернов ещё не подключена. Draft-правила не считаются проверенными.</p>)}
            </section>
          </main>}
          <details className="apollo-sources" hidden={!groupId || activeScreen !== 'check' || !!v3}><summary>Источники проверки</summary><ExistingSlot node={slots.auditDiagnostics} /><ExistingSlot node={slots.setup} /></details>

        </section>
        <section className="design-check-view-pane apollo-skills-screen" hidden={activeScreen !== 'skills'} aria-label="Тулзы">
          <SkillCheckGate client={dataOptions.v3Client} state={v3} checks={[dataOptions.reglyphClient,dataOptions.glassurClient,dataOptions.skillsClient,dataOptions.figmaAuditClient,dataOptions.patternAuditClient].filter(Boolean)}><SkillsPanel client={dataOptions.skillsClient} scopeName={scope}>
            {dataOptions.glassurClient && settings.pickerLabel==='iOS' && <GlassurSkill client={dataOptions.glassurClient} openRequest={glassurOpenRequest} />}
            {dataOptions.reglyphClient && settings.pickerLabel!=='MobileWeb' && <ReglyphSkill client={dataOptions.reglyphClient} openRequest={reglyphOpenRequest} />}
            <button className="apollo-skill-card" type="button" aria-labelledby="apollo-text-tool-card-title"
                aria-describedby="apollo-text-tool-agent apollo-text-tool-description" aria-haspopup="dialog"
                onClick={event => { textToolCard.current = event.currentTarget; setTextToolOpen(true); }}>
                <span className="apollo-skill-copy">
                  <span className="apollo-skill-title">
                    <strong id="apollo-text-tool-card-title">{textToolTitle}</strong>
                    <span id="apollo-text-tool-agent" className="apollo-skill-agent-label">Агент</span>
                  </span>
                  <span id="apollo-text-tool-description">Проверит орфографию, типографику и соответствие текстов правилам Альфа-Бизнеса</span>
                </span>
                <img className="apollo-skill-chevron" src={skillIcons['chevron-right']} alt="" />
              </button>
            {dataOptions.taskPassportClient && <TaskPassportSkill client={dataOptions.taskPassportClient} />}
            {dataOptions.textReviewerClient && <TextReviewerSkill client={dataOptions.textReviewerClient} />}
          </SkillsPanel></SkillCheckGate>
          {v3 && <details className="apollo-sources apollo-text-diagnostics">
            <summary>Диагностика проверки текстов</summary>
            {failureHistory}
            {v3.texts?.result?.coverageGaps?.length>0&&<ul>{[...new Set<string>(v3.texts.result.coverageGaps)].map(gap=><li key={gap}>{gap}</li>)}</ul>}
            <div className="apollo-text-tool-downloads">
              <Button label="Скачать отчёт" type="secondary" size="compact" onPress={()=>dataOptions.v3Client.download('texts')}/>
              <Button label="Исходный JSON" type="secondary" size="compact" disabled={!v3.agentInput?.available||v3.agentInput?.loading}
                loading={v3.agentInput?.loading} onPress={()=>void dataOptions.v3Client.downloadAgentInput()}/>
            </div>
            {v3.agentInput?.error&&<div role="status">{v3.agentInput.error}</div>}
          </details>}
        </section>
        <section className="design-check-generation-screen" hidden={activeScreen !== 'generation'} aria-label="Генерация интерфейса">
          <div className="design-check-generation"><ExistingSlot node={slots.generation} expand />
            {!slots.generation && <p className="placeholder">Генерация недоступна в этом режиме просмотра.</p>}
          </div>
        </section>
        {redesignedDesign && (summary.total !== null || v3.attempts?.components || failures.length > 0) && <div className="apollo-design-download">
          <Button label="Скачать" title="Скачать JSON" type="secondary" singleIcon
            icon={<img src={skillSharedAssets.download} width={24} height={24} alt="" />}
            onPress={()=>dataOptions.v3Client.download('components')}/>
        </div>}
        {redesignedDesign && <footer className="apollo-audit-footer apollo-audit-footer-centered" aria-label="Запуск проверки">
          <Button label={actionLabel} type={actionBusy?'secondary':'primary'} loading={actionBusy} disabled={actionDisabled} onPress={startDesignAudit}/>
        </footer>}
        {auditFooter}
        {showTextTool && createPortal(<dialog ref={textToolDialog} className="apollo-skill-dialog apollo-text-tool apollo-new"
          aria-labelledby="apollo-text-tool-title"
          onCancel={event => {
            if (event.target !== event.currentTarget) return;
            event.preventDefault();
            closeTextTool();
          }}>
          {v3 ? <TextAudit state={v3} client={dataOptions.v3Client}
            scopeName={v3.busy&&v3.kind==='texts'?textRunScope.current||scope:scope}
            onClose={closeTextTool} onStart={startTextAudit} onStop={()=>controller.stopAudit()}
            startDisabled={!state.auditReady||actionBusy||!scope} notice={compatibilityNotice}/>
            : <><header className="apollo-skill-header"><h2 id="apollo-text-tool-title">{textToolTitle}</h2>
              <button className="apollo-skill-close" type="button" aria-label="Закрыть проверку текстов" onClick={closeTextTool}><img src={skillIcons.close} alt="" /></button></header>
              <div className="apollo-results"><ExistingSlot node={slots.texts} />{!slots.texts && <p className="placeholder">Проверка текстов ещё не подключена.</p>}</div></>}
        </dialog>, document.body)}
        <Presence>{showTextTool&&checkingTexts&&textCloseConfirmation&&<SkillDialog title="Завершить проверку?" closeIcon={skillIcons.close}
          className="apollo-reglyph-confirm apollo-text-close-confirm" onClose={()=>setTextCloseConfirmation(false)}>
          <main className="apollo-skill-content"><p>Все данные будут потеряны, придётся запускать заново</p></main>
          <footer className="apollo-skill-footer"><div className="apollo-skills-actions">
            <Button label="Завершить" onPress={finishTextTool}/>
            <Button label="Остаться" type="secondary" buttonRef={textStayButton} onPress={()=>setTextCloseConfirmation(false)}/>
          </div></footer>
        </SkillDialog>}</Presence>
        <Chat controller={controller} restoreFocus={launcher} />
      </div>
    </div>
  </div>;
}

export function mountDesignCheck(container: HTMLElement, controller: Controller, slots: Slots = {}, dataOptions: DataOptions = {}) {
  const root = createRoot(container);
  flushSync(() => root.render(<DesignCheckShell controller={controller} slots={slots} dataOptions={dataOptions} />));
  return { unmount: () => { flushSync(() => root.unmount()); } };
}
export { createDesignCheckController, createExistingDialoguePort, tabDefinitions };
