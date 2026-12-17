import React, {useEffect,useId,useRef,useState,useSyncExternalStore} from 'react';
import {createPortal} from 'react-dom';
import {Button} from '../../design-check/v3/ui-app/components/Button';
import {SkillStage} from '../shared/SkillStage';
import {SkillDownloadMenu} from '../shared/SkillDownloadMenu';
import savedAssets from './saved-assets.json';
import '../../v3-audit/text-review-table.css';
import './ui.css';

const icons = require('../layer-names/assets');
const {BRIEF_FIELDS, ORIGINAL_TEXT_LIMIT, EDITORIAL_FIELDS, LINK_SIGNALS, itemSource} = require('./protocol');
const progress: Record<string,string> = {
  connecting:'Проверяем подключение к Apollo Proxy…',
  reading:'Читаем выделение в Figma…',
  awaiting_approval:'Подтвердите отправку данных флоу в Apollo Proxy.',
  analyzing:'Собираем паспорт задачи…',
  saving:'Сохраняем паспорт в Figma…',
};
const tabs = [
  {id:'main', label:'Основное', section:null},
  {id:'flow', label:'Флоу', section:'Флоу'},
  {id:'editor', label:'Для редактора', section:'Для редактора'},
  {id:'assessment', label:'Для оценки', section:'Для оценки задачи'},
  {id:'questions', label:'Вопросы дизайнеру', section:'Вопросы дизайнеру'},
] as const;
const draftPrefix = 'Черновик: ';
const confidenceLabels = {high:'Высокая',medium:'Средняя',low:'Низкая'};
const fieldLabels = {grounded:'Подтверждено',vague:'Нужно уточнить',missing:'Не хватает данных'};

type Tab = typeof tabs[number];
type Item = {value:string; source:string; screen:string|null; quote:string|null};
type Section = {title:string; rows:{label:string;items:Item[]}[]};
type EditorialContext = {
  readiness:'sufficient'|'insufficient';
  fields:Record<string,keyof typeof fieldLabels>;
  links:{from:string;to:string;signal:string;confidence:keyof typeof confidenceLabels;confirmation:'observed'|'unconfirmed'}[];
};
type OriginalFlow = {
  screens:{id:string;name:string}[];
  edges:{edgeIndex:number|null;from:string|null;to:string|null;source:string;status:'confirmed'|'hypothesis'|'unknown';
    via?:string|null;reason?:string;question?:string|null;confidence:keyof typeof confidenceLabels|'unknown'}[];
  screensWithoutOutgoing:{id:string;name:string}[];
  screenshotLimitations:{screenId:string;reason:string}[];
};
type Draft = {status:'draft';sections:Section[];editorialContext?:EditorialContext;questions?:string[];
  cover?:{title:string;subtitle:string;status:string}};
type BriefFieldId = 'taskType'|'goal'|'origin'|'risks'|'conditions';
const briefFields:{id:BriefFieldId;label:string;hint:string}[] = BRIEF_FIELDS;
type PassportState = {
  phase:string; scope:string; brief:Record<BriefFieldId,string>; validSelection:boolean; available:boolean; error:string;
  invalidBriefFields:BriefFieldId[]; stale:boolean; saved:boolean; screenNames:Record<string,string>; flowName:string; hasDiagnostic:boolean;
  freeBrief:boolean; briefText:string; scopePages:string[]; formStatus:'checking'|'ready'|'failed';
  skillVersion?:string; originalFlow?:OriginalFlow|null;
  result:Draft|{status:'brief_insufficient'|'clarification_required'|'flow_not_found';questions:string[]}|null;
};
type PassportClient = {
  subscribe:(listener:()=>void)=>()=>void; getState:()=>PassportState;
  cancel:()=>void; start:()=>Promise<void>; save:()=>Promise<void>; download:()=>void; downloadDiagnostic:()=>void; focus:(target:'flow'|'passport')=>Promise<void>;
  editField:(field:BriefFieldId,value:string)=>void; editBrief:()=>void; clearBrief:()=>void;
  editText:(value:string)=>void; checkForm:()=>Promise<void>;
};

function passportView(state:PassportState) {
  if (state.phase !== 'saving' && progress[state.phase]) return 'progress';
  if (state.result?.status === 'draft') return 'result';
  return state.formStatus === 'ready' ? 'brief' : 'setup';
}

function itemKey({value,source,screen,quote}:Item) {
  return JSON.stringify([value,source,screen,quote]);
}

function PassportTabs({active,id,items,onSelect}:{active:Tab;id:string;items:readonly Tab[];onSelect:(tab:Tab)=>void}) {
  return <div className="apollo-text-tabs" role="tablist" aria-label="Разделы паспорта">
    {items.map((tab,index) => <button key={tab.id} type="button" role="tab" id={id+'-'+tab.id}
      aria-controls={id+'-preview'} aria-selected={tab === active} tabIndex={tab === active ? 0 : -1}
      onClick={() => onSelect(tab)}
      onKeyDown={event => {
        if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
        event.preventDefault();
        const offset = event.key === 'ArrowLeft' ? -1 : 1;
        const next = items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + offset + items.length) % items.length];
        onSelect(next);
        document.getElementById(id+'-'+next.id)?.focus();
      }}>{tab.label}</button>)}
  </div>;
}

function PassportValue({item,label,showMissing,onFocus}:{item:Item;label:string;showMissing?:boolean;onFocus?:()=>void}) {
  if (label === 'Статус' && item.source === 'none' && item.value.startsWith(draftPrefix)) return <>
    <span className="apollo-passport-draft">Черновик</span>
    <small>{item.value.slice(draftPrefix.length)}</small>
  </>;
  const source = showMissing && item.source==='missing' ? 'Нужно заполнить' : itemSource(item);
  return <>
    {onFocus ? <button type="button" className="apollo-passport-flow-link" onClick={onFocus}>{item.value}</button> : <span>{item.value}</span>}
    {source && <small>{source}</small>}
    {item.quote && item.quote !== item.value && <details><summary>Цитата из источника</summary><blockquote>{item.quote}</blockquote></details>}
  </>;
}

function FlowLinks({links,screenNames,skillVersion}:{
  links:EditorialContext['links'];screenNames:Record<string,string>;skillVersion?:string;
}) {
  const groups = skillVersion === '0.5.0' ? [
    {title:'Подтверждённые переходы', links:links.filter(link => link.confirmation === 'observed' && link.signal === 'prototype')},
    {title:'Гипотезы о переходах', links:links.filter(link => link.confirmation === 'unconfirmed' && link.signal !== 'geometry')},
  ] : [{title:'Подтверждение переходов', links}];
  return groups.filter(group => group.links.length > 0).map(group => <section className="apollo-passport-panel" key={group.title}>
    <h3>{group.title}</h3>
    <dl>{group.links.map(link => <div key={[link.from,link.to,link.signal].join(':')}>
      <dt>{screenNames[link.from]} → {screenNames[link.to]}</dt>
      <dd>{LINK_SIGNALS[link.signal]} · {link.confirmation === 'observed' ? 'Подтверждён' : 'Гипотеза'}
        <small>Уверенность — {confidenceLabels[link.confidence].toLowerCase()}</small>
      </dd>
    </div>)}</dl>
  </section>);
}

function briefReadinessSummary({readiness,fields}:EditorialContext,skillVersion?:string) {
  if (readiness === 'sufficient') return 'Подтверждены все пять полей.';
  const allFieldsGrounded = Object.values(fields).every(field => field === 'grounded');
  return (skillVersion === '0.5.0' || skillVersion === '0.6.0') && allFieldsGrounded
    ? 'Контекст требует уточнения.' : 'Часть полей требует уточнения.';
}

const unknownTransitionReasons:Record<string,string> = {
  'prototype-target-missing':'Цель перехода отсутствует в прототипе.',
  'target-not-collected-or-not-a-screen':'Цель перехода вне собранных экранов.',
  'connector-does-not-join-two-distinct-screen-frames':'Стрелка не соединяет два разных экрана.',
};

function OriginalFlowEvidence({flow}:{flow:OriginalFlow}) {
  const names=new Map(flow.screens.map(screen=>[screen.id,screen.name]));
  const groups=[
    {title:'Переходы из прототипа',edges:flow.edges.filter(edge=>edge.status==='confirmed' && edge.source==='prototype')},
    {title:'Гипотезы о переходах',edges:flow.edges.filter(edge=>edge.status==='hypothesis')},
    {title:'Неизвестные переходы',edges:flow.edges.filter(edge=>edge.status==='unknown')},
  ];
  return <>
    {groups.map(({title,edges})=>edges.length>0 && <section className="apollo-passport-panel" key={title}>
      <h3>{title}</h3><dl>{edges.map(edge=><div key={edge.edgeIndex ?? JSON.stringify(edge)}>
        <dt>{names.get(edge.from || '') || 'Неизвестный экран'} → {names.get(edge.to || '') || 'Неизвестный экран'}</dt>
        {edge.via && <dd>{edge.via}</dd>}
        {edge.reason && <dd>{unknownTransitionReasons[edge.reason] || edge.reason}</dd>}
        {edge.confidence!=='unknown' && <dd>Уверенность — {confidenceLabels[edge.confidence].toLowerCase()}</dd>}
        {edge.question && <dd>{edge.question}</dd>}
      </div>)}</dl>
    </section>)}
    {flow.screensWithoutOutgoing.length>0 && <section className="apollo-passport-panel">
      <h3>Экраны без установленного исходящего перехода</h3>
      <ul>{flow.screensWithoutOutgoing.map(screen=><li key={screen.id}>{screen.name}</li>)}</ul>
    </section>}
    {flow.screenshotLimitations.length>0 && <section className="apollo-passport-panel">
      <h3>Ограничения скриншотов</h3>
      <ul>{flow.screenshotLimitations.map(({screenId,reason})=><li key={screenId}>{names.get(screenId)} · {reason}</li>)}</ul>
    </section>}
  </>;
}

function PassportQuestions({sections,additional=[]}:{sections:Section[];additional?:string[]}) {
  const questions=sections.flatMap(section=>section.rows.flatMap(row=>row.items));
  const present=new Set(questions.map(item=>item.value));
  for (const value of additional) {
    if (present.has(value)) continue;
    present.add(value);
    questions.push({value,source:'none',screen:null,quote:null});
  }
  if (!questions.length || questions.length===1 && questions[0].value==='Не указано' && questions[0].source==='none')
    return <p className="apollo-passport-panel">Не указано</p>;
  return <ol className="apollo-passport-panel apollo-passport-questions" role="list">
    {questions.map((item,index)=><li key={itemKey(item)} data-source={item.source}>
      <span aria-hidden="true">{index+1}.</span>
      <div><PassportValue item={item} label="" /></div>
    </li>)}
  </ol>;
}

function PassportPreview({draft,screenNames,skillVersion,originalFlow,tab,id,focusFlow}:{
  draft:Draft;screenNames:Record<string,string>;skillVersion?:string;originalFlow?:OriginalFlow|null;tab:Tab;id:string;focusFlow:()=>void;
}) {
  const {sections,editorialContext} = draft;
  const sparse=skillVersion==='0.7.0';
  const shown = sections.filter(section => tab.section
    ? section.title === tab.section
    : !tabs.some(option => option.section === section.title));
  return <div className="apollo-passport-preview" id={id+'-preview'} role="tabpanel" aria-labelledby={id+'-'+tab.id} tabIndex={0}>
    {tab.id==='questions' ? <PassportQuestions sections={shown} additional={draft.questions} /> : <>
      {tab.id==='main' && draft.cover && !shown.some(section=>section.title==='Паспорт') &&
        <section className="apollo-passport-panel">
          <h3>{draft.cover.title}</h3>
          <button type="button" className="apollo-passport-flow-link" onClick={focusFlow}>{draft.cover.subtitle}</button>
          <p>{draft.cover.status}</p>
        </section>}
      {!sparse && shown.length===0 && <p className="apollo-passport-panel">Не указано</p>}
      {shown.map(section => <section className="apollo-passport-panel" key={section.title}>
      {tab.id === 'main' && <h3>{section.title}</h3>}
      <dl>{section.rows.map(row => <div key={row.label+JSON.stringify(row.items)}>
        <dt>{row.label}</dt>
        {row.items.map(item => <dd key={itemKey(item)} data-source={item.source}>
          <PassportValue item={item} label={row.label} showMissing={sparse}
            onFocus={section.title==='Паспорт' && row.label==='Флоу' ? focusFlow : undefined} />
        </dd>)}
      </div>)}</dl>
    </section>)}
    </>}
    {tab.id === 'assessment' && !originalFlow && <section className="apollo-passport-panel">
      <h3>Достаточность брифа</h3>
      {editorialContext ? <>
        <p>{briefReadinessSummary(editorialContext,skillVersion)}</p>
        <dl>{Object.keys(EDITORIAL_FIELDS).map(key => <div key={key}>
          <dt>{EDITORIAL_FIELDS[key]}</dt><dd>{fieldLabels[editorialContext.fields[key]]}</dd>
        </div>)}</dl>
      </> : <p>Достаточность не подтверждена.</p>}
    </section>}
    {tab.id === 'flow' && (originalFlow ? <OriginalFlowEvidence flow={originalFlow} /> : editorialContext &&
      <FlowLinks links={editorialContext.links} screenNames={screenNames} skillVersion={skillVersion} />)}
  </div>;
}

function BriefForm({client,state,id}:{client:PassportClient;state:PassportState;id:string}) {
  const questions = state.result && state.result.status!=='draft' ? Array.from(new Set(state.result.questions)) : [];
  const invalidFields = new Set(state.invalidBriefFields);
  return <section className="apollo-passport-brief" aria-labelledby={id+'-brief-title'}>
    <div className="apollo-passport-brief-heading">
      <div>
        <h3 id={id+'-brief-title'}>Бриф дизайнера</h3>
        {(state.freeBrief ? state.briefText : Object.values(state.brief).some(Boolean)) && <button type="button" onClick={() => {
          client.clearBrief();
          document.getElementById(id+(state.freeBrief ? '-brief-text' : '-taskType'))?.focus();
        }}>Очистить форму</button>}
      </div>
      <p id={id+'-brief-hint'}>{state.freeBrief ?
        'Кратко опишите, что меняется, для кого и в каком продукте. Сюда же можно добавить ссылку на флоу.' :
        'Заполните хотя бы одно из первых трёх полей. Минимум 15 слов в брифе.'}</p>
    </div>
    {state.error && <p id={id+'-brief-error'} className="apollo-passport-error" role="alert">{state.error}</p>}
    {!!state.scopePages.length && <ul>{state.scopePages.map(page=><li key={page}>{page}</li>)}</ul>}
    {state.result?.status==='flow_not_found' && <p role="status">В области не найдены экраны флоу.</p>}
    {questions.length > 0 && <div className="apollo-passport-brief-questions" role="alert">
      <h3>{state.result?.status==='flow_not_found' ? 'Что уточнить' : 'Дополните бриф'}</h3>
      <ul>{questions.map(question => <li key={question}>{question}</li>)}</ul>
    </div>}
    <div className="apollo-passport-brief-fields">
      {state.freeBrief ? <textarea id={id+'-brief-text'} rows={5} maxLength={ORIGINAL_TEXT_LIMIT}
        aria-labelledby={id+'-brief-title'} aria-invalid={!!state.error}
        aria-describedby={id+'-brief-hint'+(state.error ? ' '+id+'-brief-error' : '')}
        value={state.briefText} onChange={event=>client.editText(event.currentTarget.value)} />
      : briefFields.map(field => {
        const fieldId = id+'-'+field.id;
        const invalid = invalidFields.has(field.id);
        return <div key={field.id}>
          <label htmlFor={fieldId} className="design-check-sr-only">{field.label}</label>
          <textarea id={fieldId} rows={2} aria-invalid={invalid} aria-describedby={fieldId+'-hint'+(invalid ? ' '+id+'-brief-error' : '')}
            maxLength={ORIGINAL_TEXT_LIMIT} placeholder={field.label} value={state.brief[field.id]}
            onChange={event => client.editField(field.id,event.currentTarget.value)} />
          <p id={fieldId+'-hint'}>{field.hint}</p>
        </div>;
      })}
    </div>
  </section>;
}

function Actions({client,state,stage,newPassport,start}:{
  client:PassportClient;state:PassportState;stage?:string;newPassport:()=>void;start:()=>void;
}) {
  if (stage) return <Button label="Остановить" type="secondary" loading onPress={client.cancel} />;
  if (state.result?.status !== 'draft') {
    if (state.formStatus === 'failed') return <Button label="Повторить" onPress={() => void client.checkForm()} />;
    return <Button label="Собрать паспорт" disabled={state.formStatus !== 'ready' || !state.freeBrief && !state.validSelection} onPress={start} />;
  }
  const saving = state.phase === 'saving';
  return <>
    <Button label="Новый паспорт" type="secondary" disabled={saving} onPress={newPassport} />
    <Button label={saving ? 'Добавляем в Figma' : 'Добавить в Figma'} loading={saving}
      disabled={saving || state.stale || state.saved || !state.available} onPress={() => void client.save()} />
  </>;
}

function Content({client,state,id,stage,tab}:{
  client:PassportClient;state:PassportState;id:string;stage?:string;tab:Tab;
}) {
  if (stage) return <SkillStage idle message={stage} announce={false}
    description={<p className="apollo-skill-scope-name" title={state.flowName}>{state.flowName}</p>} />;
  if (state.result?.status !== 'draft' && state.formStatus === 'checking')
    return <SkillStage idle message={progress.connecting} />;
  if (state.result?.status !== 'draft' && state.formStatus === 'failed')
    return <p className="apollo-passport-error" role="alert">{state.error}</p>;
  if (state.result?.status !== 'draft') return <>
    <div className="apollo-passport-invitation">
      <SkillStage message={<>Посмотрю макеты, сформирую описание<br />и паспорт задачи</>} announce={false}
        description={<p className="apollo-skill-scope-name" title={state.scope} role="status">
          {state.scope || (state.freeBrief ? 'Выделите область, добавьте ссылку или используйте секцию «На проверку».' :
            'Выделите секцию, группу или экраны в Figma.')}</p>} />
    </div>
    <BriefForm client={client} state={state} id={id} />
  </>;
  return <>
    {state.error && <p className="apollo-passport-error" role="alert">{state.error}</p>}
    {state.saved && <div className="apollo-passport-saved">
      <p role="status">
        <span className="apollo-passport-saved-indicator" aria-hidden="true"><img src={savedAssets.status} width={40} height={40} alt="" /></span>
        Паспорт сохранён
      </p>
      <button type="button" aria-label="Перейти к паспорту" title="Перейти к паспорту" onClick={() => void client.focus('passport')}>
        <img src={savedAssets.chevron} width={16} height={16} alt="" />
      </button>
    </div>}
    {!state.available && !state.saved && <p role="status">Добавить паспорт в Figma можно после завершения другой операции Apollo.</p>}
    <PassportPreview draft={state.result} screenNames={state.screenNames} skillVersion={state.skillVersion} originalFlow={state.originalFlow}
      tab={tab} id={id} focusFlow={()=>void client.focus('flow')} />
  </>;
}

export function TaskPassportSkill({client,onOpen}:{client:PassportClient;onOpen?:(button:HTMLButtonElement)=>void}) {
  const state = useSyncExternalStore(client.subscribe,client.getState);
  const [open,setOpen] = useState(false);
  const [tab,setTab] = useState<Tab>(tabs[0]);
  const id = useId(), card = useRef<HTMLButtonElement>(null), dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLElement>(null);
  const saving = state.phase === 'saving';
  const view = passportView(state);
  const stage = view === 'progress' ? progress[state.phase] : undefined;
  const hasResult = view === 'result';
  const shownTabs=state.result?.status==='draft' && state.skillVersion==='0.7.0' ? tabs.filter(item=>
    item.id!=='assessment' && (item.id==='main' || item.id==='flow' && !!state.originalFlow ||
      state.result?.status==='draft' && (state.result.sections.some(section=>section.title===item.section) ||
        item.id==='questions' && !!state.result.questions?.length))) : tabs;
  const activeTab=shownTabs.includes(tab) ? tab : tabs[0];
  useEffect(() => {
    if (!open) return;
    const node = dialog.current, opener = card.current;
    node?.showModal();
    return () => { node?.close(); opener?.focus({preventScroll:true}); };
  },[open]);
  useEffect(() => {
    if (!open) return;
    if (state.saved && content.current) content.current.scrollTop=0;
    if (!dialog.current?.contains(document.activeElement)) content.current?.focus();
  },[open,view,saving,state.saved]);
  const close = () => { if (!saving) setOpen(false); };
  function selectTab(next:Tab) {
    setTab(next);
    if (content.current) content.current.scrollTop = 0;
  }
  function newPassport() {
    void client.checkForm();
    client.editBrief();
    selectTab(tabs[0]);
  }
  function start() {
    void client.start();
    const [firstInvalid] = client.getState().invalidBriefFields;
    if (firstInvalid) document.getElementById(id+'-'+firstInvalid)?.focus();
    if (client.getState().freeBrief && client.getState().error) document.getElementById(id+'-brief-text')?.focus();
  }

  return <>
    <button ref={card} className="apollo-skill-card apollo-passport-card" type="button" aria-haspopup="dialog"
      aria-labelledby={id+'-card'} aria-describedby={id+'-agent '+id+'-description'} onClick={event => {
        if (onOpen) onOpen(event.currentTarget);
        else { if (!hasResult) void client.checkForm(); setOpen(true); }
      }}>
      <span className="apollo-skill-copy">
        <span className="apollo-skill-title"><strong id={id+'-card'}>Паспорт задачи</strong>
          <span className="apollo-skill-agent-label" id={id+'-agent'}>Агент</span></span>
        <span id={id+'-description'}>{stage || 'Соберёт для редактора описание задачи, сценарий по экранам и вопросы к брифу'}</span>
      </span>
      <img className="apollo-skill-chevron" src={icons['chevron-right']} alt="" />
    </button>
    {open && createPortal(<dialog ref={dialog} className="apollo-skill-dialog apollo-passport-dialog apollo-new" data-view={view} aria-labelledby={id+'-title'}
      onCancel={event => {event.preventDefault(); close();}}>
      <header className={'apollo-skill-header'+(hasResult ? ' apollo-passport-header-tabs' : '')}>
        <h2 id={id+'-title'}>Паспорт задачи</h2>
        <button className="apollo-skill-close" type="button" aria-label="Закрыть паспорт задачи"
          disabled={saving} onClick={close}><img src={icons.close} alt="" /></button>
        {hasResult && <PassportTabs active={activeTab} id={id} items={shownTabs} onSelect={selectTab} />}
      </header>
      {(stage || saving) && <p className="design-check-sr-only" role="status">{stage || progress.saving}</p>}
      <main ref={content} className="apollo-skill-content apollo-passport-content" data-view={view}
        data-free-brief={view === 'brief' && state.freeBrief ? '' : undefined} tabIndex={-1} aria-busy={!!stage || saving}>
        <Content client={client} state={state} id={id} stage={stage} tab={activeTab} />
      </main>
      <footer className="apollo-skill-footer" aria-label="Действия паспорта задачи"><div className="apollo-skills-actions">
        <Actions client={client} state={state} stage={stage} newPassport={newPassport} start={start} />
      </div></footer>
      <SkillDownloadMenu filesLabel="Файлы паспорта задачи" actions={[
        {label:'Скачать CSV',available:hasResult,onPress:client.download},
        {label:'Скачать диагностику',available:state.hasDiagnostic,onPress:client.downloadDiagnostic},
      ]}/>
    </dialog>,document.body)}
  </>;
}
