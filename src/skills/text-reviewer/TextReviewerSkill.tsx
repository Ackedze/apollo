import React, {useEffect,useId,useRef,useState,useSyncExternalStore} from 'react';
import {createPortal} from 'react-dom';
import {Button} from '../../design-check/v3/ui-app/components/Button';
import {SkillStage} from '../shared/SkillStage';
import {SkillDownloadMenu} from '../shared/SkillDownloadMenu';
import './ui.css';

const icons = require('../layer-names/assets');
const {progress} = require('./client');
const {VERDICTS,SIGNALS,HOW,CHANGES,COVERAGE,RECOMMENDATIONS,DECISIONS,GATE_LABELS,
  readinessLabel,passedGate,historyEntry,historyLabel,clarificationFields,clarificationText,PASSPORT_TEXT_MAX} = require('./protocol');
const title = 'Редакторское ревью';
const description = 'Проверит тексты и сценарий по паспорту задачи, предложит правки и определит, подходит ли задача для fast-track';

type Finding = {id:string;screenId:string;signal:string;how:string;issue:string;evidence:string;variant:string|null;repeat:boolean};
type Reason = {kind:string;message:string};
type Readiness = {status:string;basis:string};
type Routing = {
  readiness:Readiness;recommendation:{status:string;reasons:Reason[]};
  gates:Record<string,{status:string;reasons:Reason[]}>;editorDecision:{status:'pending'};
};
type Stop = {recommendation:{status:'stopped';reasons:Reason[]}};
type Review = {
  name:string;run:number;verdict?:string;gaps:string[];hub:string|null;
  screens:{id:string;name:string}[]; findings:Finding[];
  counts:{red:number;yellow:number;nonText:number};
  toFastTrack:{screenId:string;issue:string}[];
  coverage:{requirementId:string;screenId:string|null;status:string;text:string;evidence:string}[];
  comparison:{newCount:number;counts:Record<string,number>;changes:{id:string;screenId:string;issue:string;status:string}[]}|null;
  history:{open:{repeat:boolean}[];runs:unknown[];stats:{given:number;asRecommended:number;ownWay:number}};
} & Partial<Routing>;
type ReviewObservation = {check:string;criterion:string;original?:string|null;issue:string;source:string;confidence:string;
  action:string;variant?:string|null;signal:string;repeat:boolean};
type ScreenStatus = 'checked-issues'|'checked-clean'|'checked-partial'|'not-checked';
type OriginalReview = {
  flowName:string;run:number;verdict:'fast-track'|'classic'|'stopped';reason:string;
  textOnlyReadiness:'text-only'|'mixed'|'requires-design/product';
  practicalDecision?:{label:string;reason:string};
  coverage:{reviewed:number;total:number;label:'complete'|'partial'|'none';limitations:string[]};
  screens:{id:string;name:string;status:ScreenStatus;recs:ReviewObservation[]}[];
  requirements:{requirement:string;status:string;screenId?:string|null;screenIds?:string[];screenName?:string|null;
    evidence:string;gap?:string;nextStep?:string}[];
  flowRecs?:Array<ReviewObservation & {screenId?:string|null;screenName?:string|null}>;
  toFastTrack:string[];
  sinceLast:{asRecommended:number;ownWay:number;notFixed:number;newItems:number;notFixedList:string[]}|null;
  history:{run:number;date:string;verdict:'fast-track'|'classic'|'stopped'}[];
};
type Context = {status:string;name?:string;screens?:number;missing?:string[];previous?:boolean;passportRevision?:string;
  passportCandidates?:{id:string;name:string}[];passportQuestion?:string|null;originals?:boolean};
type OriginalResult = {review:OriginalReview;order:{id:string;name:string}[];transitions:{from:string;to:string;via?:string|null}[];
  imageLimitations?:string[]};
type State = {phase:string;checking:boolean;context:Context|null;result:Review|Stop|null;originalResult?:OriginalResult|null;clarifyOriginal?:boolean;
  originalStop?:string[]|null;
  stale:boolean;saved:boolean;passportSaved:boolean;available:boolean;error:string;pinned:boolean;inputChanged:boolean;hasDiagnostic:boolean};
type Client = {
  subscribe:(f:()=>void)=>()=>void;getState:()=>State;shown:(value:boolean)=>void;inspect:()=>void;
  start:(fields?:Record<string,string>)=>Promise<void>;save:()=>Promise<void>;focus:(screenId:string)=>Promise<void>;cancel:()=>void;download:()=>void;downloadDiagnostic:()=>void;
  choosePassport:(id:string)=>void;
  clarify:()=>void;
};

function ContextSummary({context,checking,choosePassport,id}:{context:Context|null;checking:boolean;choosePassport:(id:string)=>void;id:string}) {
  if (checking) return <p role="status">Проверяем выделение и паспорт…</p>;
  if (context?.status === 'error') return null;
  if (!context || context.status === 'selection') return <p>Выделите секцию, группу или несколько экранов. Паспорт можно выделить вместе с флоу.</p>;
  return <>
    <h3>{context.name}</h3>
    <p className="apollo-review-secondary">Экранов в ревью — {context.screens}</p>
    {context.status === 'ready' && <p role="status">{context.missing?.length ? 'Паспорт заполнен частично.' : 'Паспорт заполнен.'}
      {context.previous ? ' Продолжим сохранённое ревью.' : ''}</p>}
    {context.status === 'missing' && <p role="status">Паспорт этого флоу не найден. Выделите его вместе с экранами или соберите через «Паспорт задачи».</p>}
    {context.status === 'ambiguous' && (context.passportCandidates?.length ? <div className="apollo-review-passport-choice">
      <label htmlFor={id}>{context.passportQuestion || 'Какой паспорт относится к этому флоу?'}</label>
      <select id={id} value="" onChange={event=>choosePassport(event.currentTarget.value)}>
        <option value="" disabled>Выберите паспорт задачи</option>
        {context.passportCandidates.map(option=><option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
    </div> : <p role="status">Найдено несколько паспортов. Выделите только нужный вместе с экранами.</p>)}
    {context.status === 'incomplete' && <div role="status"><p>{context.originals?'Паспорт заполнен частично.':'Перед ревью нужно дополнить паспорт задачи.'}</p><ul>
      {context.missing?.map(item => <li key={item}>{item}</li>)}
    </ul></div>}
  </>;
}

const originalStatuses:Record<ScreenStatus,string> = {
  'checked-issues':'Проверен с замечаниями','checked-clean':'Проверен без замечаний',
  'checked-partial':'Проверен частично','not-checked':'Не проверен',
};
const originalVerdicts = {'fast-track':'Fast-track',classic:'Классическое ревью',stopped:'Ревью остановлено'};
const originalReadiness = {
  'text-only':'Достаточно правок текстом',mixed:'Нужны правки текста и дизайна',
  'requires-design/product':'Нужны изменения дизайна или продукта',
};
const originalCoverage = {complete:'Полное',partial:'Частичное',none:'Нет покрытия'};

function Observation({row,screen}:{row:ReviewObservation;screen?:string}) {
  return <article>
    <p className="apollo-review-signal" data-signal={row.signal}>
      {[screen,row.check,SIGNALS[row.signal],row.repeat?'Повтор':''].filter(Boolean).join(' · ')}
    </p>
    <p><strong>{row.issue}</strong></p>
    <dl>
      <div><dt>Критерий</dt><dd>{row.criterion}</dd></div>
      {row.original && <div><dt>Исходный текст</dt><dd>{row.original}</dd></div>}
      <div><dt>Основание</dt><dd>{row.source}</dd></div>
      <div><dt>Уверенность</dt><dd>{row.confidence}</dd></div>
      <div><dt>Следующее действие</dt><dd>{row.action}</dd></div>
    </dl>
    {row.variant && <p className="apollo-review-variant"><strong>Вариант</strong> {row.variant}</p>}
  </article>;
}

function OriginalReviewResult({result,focus,stale}:{result:OriginalResult;focus:(id:string)=>void;stale:boolean}) {
  const {review,order,transitions}=result;
  const names=new Map(review.screens.map(screen=>[screen.id,screen.name]));
  const limitations=[...new Set([...review.coverage.limitations,...(result.imageLimitations || [])])];
  return <>
    <section aria-label="Итоги ревью">
      <p className="apollo-review-secondary">{review.flowName} · Запуск {review.run}</p>
      <div className="apollo-review-assessments">
        {review.practicalDecision ? <section><h4>Что делать с замечаниями</h4>
          <p>{review.practicalDecision.label}</p><p>{review.practicalDecision.reason}</p>
        </section> : <section><h4>Готовность к правкам</h4><p>{originalReadiness[review.textOnlyReadiness]}</p></section>}
        <section><h4>Рекомендация по маршруту</h4><p>{originalVerdicts[review.verdict]}</p>
          <p>{review.reason}</p><p className="apollo-review-secondary">Решение принимает редактор.</p>
        </section>
      </div>
      <p>{originalCoverage[review.coverage.label]} · Проверено {review.coverage.reviewed} из {review.coverage.total} экранов</p>
      {limitations.length > 0 && <ul>{limitations.map(reason=><li key={reason}>{reason}</li>)}</ul>}
    </section>
    {review.requirements.length>0 && <details><summary>Покрытие требований паспорта ({review.requirements.length})</summary>
      <dl>{review.requirements.map(item=><div key={item.requirement}>
        <dt>{item.requirement}</dt>
        <dd>{[item.status,item.screenIds?.map(id=>names.get(id)).filter(Boolean).join(', ') ||
          item.screenName || (item.screenId && names.get(item.screenId)),item.evidence].filter(Boolean).join(' · ')}
          {review.practicalDecision && item.status!=='выполнено' && <>
            {item.gap && <p>Не подтверждено · {item.gap}</p>}
            {item.nextStep && <p>Чтобы проверить · {item.nextStep}</p>}
          </>}
        </dd>
      </div>)}</dl>
    </details>}
    <section aria-label="Проверка экранов"><h4>Проверка экранов</h4>
      {review.screens.map(screen=><details key={screen.id}>
        <summary>{screen.name} <span className="apollo-review-secondary">· {originalStatuses[screen.status]}</span></summary>
        <Button label="Показать экран" type="secondary" size="compact" disabled={stale} onPress={()=>focus(screen.id)} />
        {screen.recs.map(row=><Observation key={JSON.stringify(row)} row={row} />)}
      </details>)}
    </section>
    {review.flowRecs?.length ? <section aria-label="Наблюдения по флоу"><h4>Наблюдения по флоу</h4>
      {review.flowRecs.map(row=><Observation key={JSON.stringify(row)} row={row}
        screen={row.screenId ? row.screenName || names.get(row.screenId) : 'Флоу целиком'}/>)}
    </section> : null}
    {order.length > 1 && <details><summary>Предложенный порядок просмотра</summary>
      <ol>{order.map(screen=><li key={screen.id}>{screen.name}</li>)}</ol>
    </details>}
    {transitions.length > 0 && <details><summary>Переходы из прототипа</summary><ul>
      {transitions.map(({from,to,via})=><li key={JSON.stringify([from,to,via])}>{names.get(from)} → {names.get(to)}{via ? ' · '+via : ''}</li>)}
    </ul></details>}
    {review.toFastTrack.length > 0 && <section><h4>Что исправить до fast-track</h4>
      <ul>{review.toFastTrack.map(step=><li key={step}>{step}</li>)}</ul>
    </section>}
    {review.sinceLast && <details><summary>С прошлого запуска</summary>
      <p>По рекомендации — {review.sinceLast.asRecommended} · По-своему — {review.sinceLast.ownWay} · Не исправлено — {review.sinceLast.notFixed} · Новых — {review.sinceLast.newItems}</p>
      {review.sinceLast.notFixedList.length>0 && <ul>{review.sinceLast.notFixedList.map(item=><li key={item}>{item}</li>)}</ul>}
    </details>}
    {review.history.length > 1 && <details><summary>История запусков</summary><ul>
      {review.history.map(run=><li key={run.run}>Запуск {run.run} · {run.date} · {originalVerdicts[run.verdict]}</li>)}
    </ul></details>}
  </>;
}

function ReasonList({reasons}:{reasons:Reason[]}) {
  if (!reasons.length) return null;
  const messages = new Map(reasons.map(reason=>[reason.kind+'\0'+reason.message,reason.message]));
  return <ul>{Array.from(messages,([key,message])=><li key={key}>{message}</li>)}</ul>;
}

function ReviewRouting({readiness,recommendation,gates,editorDecision}:Routing) {
  return <>
    <div className="apollo-review-assessments">
      <section aria-labelledby="apollo-review-readiness">
        <h4 id="apollo-review-readiness">Готовность к правкам текстом</h4>
        <p>{readinessLabel(readiness)}</p>
        {readiness.basis === 'partial' && <p className="apollo-review-secondary">Опора частичная</p>}
      </section>
      <section aria-labelledby="apollo-review-routing">
        <h4 id="apollo-review-routing">Маршрут ревью</h4>
        <p>{RECOMMENDATIONS[recommendation.status]}</p>
        <p className="apollo-review-secondary"><strong>Решение редактора</strong> · <span>{DECISIONS[editorDecision.status]}</span></p>
        <ReasonList reasons={recommendation.reasons}/>
      </section>
    </div>
    <details><summary>Основания рекомендации</summary><dl>{Object.entries(GATE_LABELS).map(([key,label])=><div key={key}>
      <dt>{String(label)}</dt><dd>
        {passedGate(gates[key].status)?'Подтверждено':'Требует проверки'}
        <ReasonList reasons={gates[key].reasons}/>
      </dd>
    </div>)}</dl></details>
  </>;
}

function ReviewResult({result,focus,stale}:{result:Review;focus:(id:string)=>void;stale:boolean}) {
  const names = new Map(result.screens.map(s => [s.id,s.name]));
  return <>
    <section aria-label="Итоги ревью" className="apollo-review-summary">
      <p className="apollo-review-secondary">{result.name} · Запуск {result.run}</p>
      {result.readiness && result.recommendation && result.gates && result.editorDecision
        ? <ReviewRouting readiness={result.readiness} recommendation={result.recommendation} gates={result.gates} editorDecision={result.editorDecision}/>
        : <h3 data-verdict={result.verdict}>{VERDICTS[result.verdict || '']}</h3>}
      <p>Важных — {result.counts.red} · Рекомендаций — {result.counts.yellow} · Требуют правки флоу — {result.counts.nonText}</p>
      {result.gaps.length > 0 && <details><summary>Пробелы покрытия ({result.gaps.length})</summary><ul>
        {result.gaps.map(gap => <li key={gap}>{gap}</li>)}
      </ul></details>}
    </section>
    {result.toFastTrack.length > 0 && <section aria-label="Что исправить до fast-track">
      <h4>Что исправить до fast-track</h4><ul>{result.toFastTrack.map(row => <li key={row.screenId+row.issue}><strong>{names.get(row.screenId)}</strong> — {row.issue}</li>)}</ul>
    </section>}
    <details><summary>Покрытие паспорта ({result.coverage.length})</summary><dl>{result.coverage.map(row => <div key={row.requirementId}>
      <dt>{row.text}</dt><dd>{[COVERAGE[row.status],row.screenId && names.get(row.screenId),row.evidence].filter(Boolean).join(' · ')}</dd>
    </div>)}</dl></details>
    <section aria-label="Рекомендации по экранам"><h4>Рекомендации по экранам</h4>
      {result.screens.map(screen => {
        const rows=result.findings.filter(f => f.screenId === screen.id);
        return <details key={screen.id} open={rows.length > 0 && result.screens.length === 1}>
          <summary>{screen.name} <span className="apollo-review-secondary">{rows.length ? ' · '+rows.length : ' · Без замечаний'}</span></summary>
          <Button label="Показать экран" type="secondary" size="compact" disabled={stale} onPress={()=>focus(screen.id)} />
          {rows.map(f => <article key={f.id}>
            <p className="apollo-review-signal" data-signal={f.signal}>{[SIGNALS[f.signal],HOW[f.how],f.repeat?'Повтор':''].filter(Boolean).join(' · ')}</p>
            <p><strong>{f.issue}</strong></p><p className="apollo-review-secondary">{f.evidence}</p>
            {f.variant && <p className="apollo-review-variant"><strong>Вариант</strong> {f.variant}</p>}
          </article>)}
        </details>;
      })}
    </section>
    {result.comparison && <details><summary>С прошлого запуска</summary>
      <p>{Object.entries(result.comparison.counts).map(([key,n]) => CHANGES[key]+' — '+n).concat('Новых — '+result.comparison.newCount).join(' · ')}</p>
      <ul>{result.comparison.changes.map(row => <li key={row.id}>{CHANGES[row.status]} · {names.get(row.screenId)} — {row.issue}</li>)}</ul>
    </details>}
    {result.history.runs.length > 1 && <details><summary>История запусков</summary>
      <p>Всего рекомендаций — {result.history.stats.given} · По рекомендации — {result.history.stats.asRecommended} · По-своему — {result.history.stats.ownWay} · Повторяются — {result.history.open.filter(item => item.repeat).length}</p>
      <ul>{result.history.runs.map(row => {
        const item=historyEntry(row);
        return <li key={item.run}>Запуск {item.run} · {item.date.slice(0,10)} · {historyLabel(row)}</li>;
      })}</ul>
    </details>}
  </>;
}

function reviewView(state:State) {
  const {result,originalResult,originalStop,stale,saved,passportSaved,available,phase,context,checking,error}=state;
  const review=result && 'run' in result ? result : null, stopped=result && !review ? result.recommendation : null;
  const hasResult=!!(result || originalResult || originalStop), canSave=!!review || !!originalResult && originalResult.review.verdict!=='stopped';
  const stage=progress[phase];
  const saving=phase==='saving' || phase==='saving-passport';
  const fields:{field:string;label:string}[]=context?.originals ?
    state.clarifyOriginal ? clarificationFields({...context,status:'incomplete'}) : [] :
    clarificationFields(context,stale ? undefined : stopped?.reasons);
  const revision=context?.passportRevision;
  const clarifying=state.pinned && !stage && !checking && !!revision && fields.length>0;
  const showStage=!saving && (!!stage || !hasResult && !clarifying);
  const canStart=!!context && (['ready','incomplete'].includes(context.status) || context.originals && context.status==='missing') && !checking;
  const canClarify=!clarifying && !!context?.originals && !!context.passportRevision && !!context.missing?.length && (!canSave || saved || stale);
  return {result,originalResult,originalStop,context,phase,checking,error,review,stopped,stage,saving,fields,revision,clarifying,showStage,
    available,canClarify,canStart,saveAction:canSave && !saved && !stale,downloadCsv:!!(review || originalResult),
    selectAction:!clarifying && state.pinned && (state.inputChanged || stale),
    startAction:!clarifying && (!canSave || saved || stale),
    startLabel:state.pinned && hasResult ? 'Повторить ревью' : 'Начать ревью',
    showScope:!showStage && !stage && !clarifying && stale,
    showSavedPassport:passportSaved && !stage,showSavedReview:saved && !stale && !stage,
    showPrevious:stale && !stage && hasResult,showOutput:!stage || saving,staleOutput:stale || saving,
    showStop:!stage && !clarifying,clarificationReasons:(stale ? [] : stopped?.reasons || []).filter(reason=>
      !fields.some(({field})=>reason.kind==='passport_field_'+field)),
  };
}

function ReviewOutput({view,client}:{view:ReturnType<typeof reviewView>;client:Client}) {
  const {originalResult,originalStop,showSavedPassport,showSavedReview,showPrevious,showOutput,staleOutput,
    review,stopped,showStop}=view;
  const focus=(id:string)=>void client.focus(id);
  return <>
    {showSavedPassport && <p role="status">Уточнения сохранены в паспорте задачи.</p>}
    {showSavedReview && <p role="status">Ревью сохранено рядом с флоу.</p>}
    {showPrevious && <p role="status">Показан предыдущий результат. Запустите ревью для текущего макета.</p>}
    {review && showOutput && <ReviewResult result={review} stale={staleOutput} focus={focus} />}
    {originalResult && showOutput && <OriginalReviewResult result={originalResult} stale={staleOutput} focus={focus} />}
    {stopped && showStop && <section aria-label="Причины остановки">
      <h3>{RECOMMENDATIONS.stopped}</h3><ReasonList reasons={stopped.reasons}/>
    </section>}
    {originalStop && showStop && <section aria-label="Причины остановки">
      <h3>Ревью остановлено</h3>
      {originalStop.length>0 && <ul>{originalStop.map(question=><li key={question}>{question}</li>)}</ul>}
    </section>}
  </>;
}

function ReviewActions({client,view,values,onStart}:{
  client:Client;view:ReturnType<typeof reviewView>;values:Record<string,string>;onStart:()=>void;
}) {
  const {stage,saving,saveAction,available,clarifying,fields,canClarify,checking,selectAction,startAction,startLabel,canStart}=view;
  if (stage && !saving) return <Button label="Остановить" type="secondary" size="compact" onPress={client.cancel} />;
  const readyToClarify=available && fields.every(({field})=>clarificationText(values[field]));
  return <>
    {saveAction && <Button label="Сохранить в Figma" type="primary" size="compact"
      loading={saving} disabled={!available} onPress={()=>void client.save()} />}
    {clarifying && <Button label="Сохранить и продолжить" type="primary" size="compact"
      disabled={!readyToClarify} onPress={()=>void client.start(values)} />}
    {canClarify && <Button label="Дополнить паспорт" type="secondary" size="compact" disabled={checking || saving} onPress={client.clarify} />}
    {selectAction && <Button label="Проверить новое выделение" type="secondary" size="compact" disabled={checking || saving} onPress={client.inspect} />}
    {startAction && <Button label={startLabel} type="primary" size="compact"
      disabled={!canStart} onPress={onStart} />}
  </>;
}

export function TextReviewerSkill({client,onOpen}:{client:Client;onOpen?:(button:HTMLButtonElement)=>void}) {
  const state=useSyncExternalStore(client.subscribe,client.getState);
  const [open,setOpen]=useState(false);
  const [draft,setDraft]=useState<{revision:string;values:Record<string,string>}|null>(null);
  const id=useId(), dialog=useRef<HTMLDialogElement>(null), card=useRef<HTMLButtonElement>(null), main=useRef<HTMLElement>(null);
  const firstAnswer=useRef<HTMLTextAreaElement>(null);
  const view=reviewView(state);
  const {phase,result,originalResult,stage,context,checking,error,showStage,saving,showScope,fields,revision,clarifying}=view;
  const values=draft && draft.revision === revision ? draft.values : {};
  const firstField=fields[0]?.field;
  useEffect(() => {
    if (!open) return;
    const node=dialog.current, opener=card.current;
    node?.showModal(); client.shown(true);
    return () => { client.shown(false); node?.close(); opener?.focus({preventScroll:true}); };
  },[client,open]);
  useEffect(() => {
    if (open && !dialog.current?.contains(document.activeElement)) main.current?.focus();
  },[open,phase,result,originalResult]);
  useEffect(() => {
    if (open && clarifying && firstField) firstAnswer.current?.focus();
  },[open,clarifying,revision,firstField]);
  const close=() => { if (!saving) { setDraft(null); setOpen(false); } };
  return <>
    <button ref={card} className="apollo-skill-card" type="button" aria-haspopup="dialog" aria-labelledby={id+'-card'} aria-describedby={id+'-agent '+id+'-description'} onClick={event=>{
      if (onOpen) onOpen(event.currentTarget);
      else setOpen(true);
    }}>
      <span className="apollo-skill-copy"><span className="apollo-skill-title"><strong id={id+'-card'}>{title}</strong>
        <span className="apollo-skill-agent-label" id={id+'-agent'}>Агент</span></span>
        <span id={id+'-description'}>{description}</span></span>
      <img className="apollo-skill-chevron" src={icons['chevron-right']} alt="" />
    </button>
    {open && createPortal(<dialog ref={dialog} className="apollo-skill-dialog apollo-review-dialog apollo-new" aria-labelledby={id+'-title'}
      onCancel={event=>{event.preventDefault();close();}}>
      <header className="apollo-skill-header"><h2 id={id+'-title'}>{title}</h2>
        <button className="apollo-skill-close" type="button" aria-label="Закрыть редакторское ревью" disabled={saving} onClick={close}><img src={icons.close} alt="" /></button>
      </header>
      <main ref={main} className="apollo-skill-content apollo-review-content" tabIndex={-1} aria-busy={!!stage || checking}>
        {error && <p className="apollo-review-error" role="alert">{error}</p>}
        {showStage && <div className="apollo-review-stage">
          <SkillStage idle={!stage} announce={!!stage} message={stage || <>Проверю тексты и сценарий<br/>по паспорту задачи</>}
            description={stage ? <p className="apollo-skill-scope-name">{context?.name}</p> :
              <ContextSummary context={context} checking={checking} id={id+'-passport-choice'} choosePassport={client.choosePassport} />}/>
        </div>}
        {saving && <p role="status">{stage}</p>}
        {showScope &&
          <ContextSummary context={context} checking={checking} id={id+'-passport-choice'} choosePassport={client.choosePassport} />}
        <ReviewOutput view={view} client={client}/>
        {clarifying && revision && <section className="apollo-review-clarifications" aria-labelledby={id+'-clarification'}>
          <h3 id={id+'-clarification'}>Дополните паспорт задачи</h3>
          <ReasonList reasons={view.clarificationReasons}/>
          <p id={id+'-clarification-hint'} className="apollo-review-secondary">Ответы сохранятся в паспорте задачи и будут доступны при повторном ревью.</p>
          {fields.map(({field,label},index)=><div key={field}>
            <label htmlFor={id+'-'+field} id={id+'-'+field+'-label'}>{label}</label>
            <textarea id={id+'-'+field} ref={index === 0 ? firstAnswer : undefined} rows={3}
              aria-labelledby={id+'-'+field+'-label'} aria-describedby={id+'-clarification-hint'} required maxLength={PASSPORT_TEXT_MAX} value={values[field] || ''}
              onChange={event=>setDraft({revision,values:{...values,[field]:event.currentTarget.value}})}/>
          </div>)}
        </section>}
      </main>
      <footer className="apollo-skill-footer" aria-label="Действия с ревью"><div className="apollo-skills-actions">
        <ReviewActions client={client} view={view} values={values} onStart={()=>{setDraft(null);void client.start();}} />
      </div></footer>
      <SkillDownloadMenu filesLabel="Файлы редакторского ревью" actions={[
        {label:'Скачать CSV',available:view.downloadCsv,disabled:saving,onPress:client.download},
        {label:'Скачать диагностику',available:state.hasDiagnostic,onPress:client.downloadDiagnostic},
      ]}/>
    </dialog>,document.body)}
  </>;
}
