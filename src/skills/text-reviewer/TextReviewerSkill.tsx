import React, {useEffect,useId,useRef,useState,useSyncExternalStore} from 'react';
import {createPortal} from 'react-dom';
import {Button} from '../../design-check/v3/ui-app/components/Button';
import './ui.css';

const icons = require('../layer-names/assets');
const {progress} = require('./client');
const {VERDICTS,SIGNALS,HOW,CHANGES,COVERAGE,RECOMMENDATIONS,DECISIONS,GATE_LABELS,
  readinessLabel,passedGate,historyEntry,historyLabel} = require('./protocol');
const title = 'Редакторское ревью';
const description = 'Проверит тексты и сценарий по паспорту задачи, предложит правки и определит, подходит ли задача для fast-track';

type Finding = {id:string;screenId:string;signal:string;how:string;issue:string;evidence:string;variant:string|null;repeat:boolean};
type Reason = {kind:string;message:string};
type Readiness = {status:string;basis:string};
type Routing = {
  readiness:Readiness;recommendation:{status:string;reasons:Reason[]};
  gates:Record<string,{status:string;reasons?:Reason[]}>;editorDecision:{status:'pending'};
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
type Context = {status:string;name?:string;screens?:number;missing?:string[];previous?:boolean};
type State = {phase:string;checking:boolean;context:Context|null;result:Review|Stop|null;stale:boolean;saved:boolean;available:boolean;error:string};
type Client = {
  subscribe:(f:()=>void)=>()=>void;getState:()=>State;shown:(value:boolean)=>void;inspect:()=>void;
  start:()=>Promise<void>;save:()=>Promise<void>;focus:(screenId:string)=>Promise<void>;cancel:()=>void;download:()=>void;
};

function ContextSummary({context,checking}:{context:Context|null;checking:boolean}) {
  if (checking) return <p role="status">Проверяем выделение и паспорт…</p>;
  if (context?.status === 'error') return null;
  if (!context || context.status === 'selection') return <p>Выделите секцию, группу или несколько экранов. Паспорт можно выделить вместе с флоу.</p>;
  return <>
    <h3>{context.name}</h3>
    <p className="apollo-review-secondary">Экранов в ревью — {context.screens}</p>
    {context.status === 'ready' && <p role="status">{context.missing?.length ? 'Паспорт заполнен частично.' : 'Паспорт заполнен.'}
      {context.previous ? ' Продолжим сохранённое ревью.' : ''}</p>}
    {context.status === 'missing' && <p role="status">Паспорт этого флоу не найден. Выделите его вместе с экранами или соберите через «Паспорт задачи».</p>}
    {context.status === 'ambiguous' && <p role="status">Найдено несколько паспортов. Выделите только нужный вместе с экранами.</p>}
    {context.status === 'incomplete' && <div role="status"><p>Заполните обязательные поля паспорта и обновите выделение.</p><ul>
      {context.missing?.map(item => <li key={item}>{item}</li>)}
    </ul></div>}
  </>;
}

function ReasonList({reasons}:{reasons:Reason[]}) {
  if (!reasons.length) return null;
  const messages = new Map(reasons.map(reason=>[reason.kind+'\0'+reason.message,reason.message]));
  return <ul>{Array.from(messages,([key,message])=><li key={key}>{message}</li>)}</ul>;
}

function ReviewRouting({readiness,recommendation,gates}:Pick<Routing,'readiness'|'recommendation'|'gates'>) {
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
        <p className="apollo-review-secondary">{DECISIONS.pending}</p>
        <ReasonList reasons={recommendation.reasons}/>
      </section>
    </div>
    <details><summary>Основания рекомендации</summary><dl>{Object.entries(GATE_LABELS).map(([key,label])=><div key={key}>
      <dt>{String(label)}</dt><dd>{passedGate(gates[key].status)?'Подтверждено':'Требует проверки'}</dd>
    </div>)}</dl></details>
  </>;
}

function ReviewResult({result,focus,stale}:{result:Review;focus:(id:string)=>void;stale:boolean}) {
  const names = new Map(result.screens.map(s => [s.id,s.name]));
  return <>
    <section aria-label="Итоги ревью" className="apollo-review-summary">
      <p className="apollo-review-secondary">{result.name} · Запуск {result.run}</p>
      {result.readiness && result.recommendation && result.gates
        ? <ReviewRouting readiness={result.readiness} recommendation={result.recommendation} gates={result.gates}/>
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

export function TextReviewerSkill({client}:{client:Client}) {
  const state=useSyncExternalStore(client.subscribe,client.getState);
  const [open,setOpen]=useState(false);
  const id=useId(), dialog=useRef<HTMLDialogElement>(null), card=useRef<HTMLButtonElement>(null), main=useRef<HTMLElement>(null);
  const {result,stale,saved,available,phase,context,checking,error}=state;
  const review=result && 'run' in result ? result : null, stopped=result && !review ? result.recommendation : null;
  const stage=progress[phase];
  const saving=phase==='saving';
  useEffect(() => {
    if (!open) return;
    const node=dialog.current, opener=card.current;
    node?.showModal(); client.shown(true);
    return () => { client.shown(false); node?.close(); opener?.focus({preventScroll:true}); };
  },[client,open]);
  useEffect(() => {
    if (open && !dialog.current?.contains(document.activeElement)) main.current?.focus();
  },[open,phase,result]);
  const close=() => { if (!saving) setOpen(false); };
  return <>
    <button ref={card} className="apollo-skill-card" type="button" aria-haspopup="dialog" aria-labelledby={id+'-card'} aria-describedby={id+'-agent '+id+'-description'} onClick={()=>setOpen(true)}>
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
        {stage && <p role="status">{stage}</p>}
        {!stage && (!result || stale || context?.status !== 'ready') && <ContextSummary context={context} checking={checking} />}
        {saved && !stale && !stage && <p role="status">Ревью сохранено рядом с флоу.</p>}
        {stale && !stage && result && <p role="status">Показан предыдущий результат. Запустите ревью для текущего макета.</p>}
        {review && (!stage || saving) && <ReviewResult result={review} stale={stale || saving} focus={id=>void client.focus(id)} />}
        {stopped && !stage && <section aria-label="Причины остановки">
          <h3>{RECOMMENDATIONS.stopped}</h3><ReasonList reasons={stopped.reasons}/>
        </section>}
      </main>
      <footer className="apollo-skill-footer" aria-label="Действия с ревью"><div className="apollo-skills-actions">
        {stage && !saving ? <Button label="Остановить" type="secondary" size="compact" onPress={client.cancel} /> : <>
          {review && <Button label="Скачать CSV" type="secondary" size="compact" disabled={saving} onPress={client.download} />}
          {review && !saved && !stale && <Button label="Сохранить в Figma" type="primary" size="compact" loading={saving} disabled={!available} onPress={()=>void client.save()} />}
          {(!review || saved || stale) && context?.status === 'ready' && <Button label={result || context.previous ? 'Повторить ревью' : 'Начать ревью'} type="primary" size="compact" disabled={checking} onPress={()=>void client.start()} />}
          {(!context || context.status !== 'ready') && <Button label="Проверить выделение" type="secondary" size="compact" loading={checking} disabled={saving} onPress={client.inspect} />}
        </>}
      </div></footer>
    </dialog>,document.body)}
  </>;
}
