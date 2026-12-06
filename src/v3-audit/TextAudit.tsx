import React, {useRef,useState} from 'react';
import {AuditToast} from '../design-check/AuditToast';
import {FindingCard} from '../design-check/FindingCard';
import {MarkdownMessage} from '../design-check/MarkdownMessage';
import {Button} from '../design-check/v3/ui-app/components/Button';
import {SmallButton} from '../design-check/v3/ui-app/components/SmallButton';
import {SkillStage} from '../skills/shared/SkillStage';
import {SkillDownloadMenu} from '../skills/shared/SkillDownloadMenu';
import {SkillDialog,Presence} from '../skills/shared/SkillDialog';
import {TextReviewTable} from './TextReviewTable';
import './text-review-table.css';
const icons=require('../skills/layer-names/assets');
const {textTabs,textReviewGroups,screenTextReviewGroups,groupedTextFindings,textReplacements}=require('./text-review-model');

type ScreenFinding={
 scopeNodeId:string;scopeName:string;primaryGroup:{id:string;label:string};
 priority:'error'|'warning'|'info';category:string;message:string;sources:{path:string;ruleId:string}[];
};
function TextReviewTabs({counts,active,onSelect}:{counts:Record<string,number>;active:string;onSelect:(id:string)=>void}){
 const available=textTabs.filter((tab:any)=>counts[tab.id]);
 return <div className="apollo-text-tabs" role="tablist" aria-label="Замечания к текстам">
  {available.map((tab:any)=><button key={tab.id} type="button" role="tab" id={'text-tab-'+tab.id} aria-controls="text-review-panel"
   aria-label={tab.label+' · '+counts[tab.id]} aria-selected={active===tab.id} tabIndex={active===tab.id?0:-1}
   onClick={()=>onSelect(tab.id)} onKeyDown={event=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    event.preventDefault();
    const index=available.findIndex((item:any)=>item.id===active);
    const next=available[event.key==='Home'?0:event.key==='End'?available.length-1:(index+(event.key==='ArrowLeft'?-1:1)+available.length)%available.length];
    if(next){onSelect(next.id);document.getElementById('text-tab-'+next.id)?.focus();}
   }}><span>{tab.label}</span><span className="apollo-chip-count">{counts[tab.id]}</span></button>)}
 </div>;
}

function TextReviewFooter({checking,stopping,showResults,modelFailed,startDisabled,busy,onStart,onStop}:{
 checking:boolean;stopping:boolean;showResults:boolean;modelFailed:boolean;startDisabled:boolean;busy:boolean;
 onStart:()=>void;onStop:()=>void;
}){
 return <footer className="apollo-skill-footer" aria-label="Действия проверки текстов"><div className="apollo-skills-actions">
   {checking?<Button label={stopping?'Останавливаем':'Остановить'} type="secondary" loading disabled={stopping} onPress={onStop}/>
    :showResults?<Button label="Новая проверка" type="secondary" disabled={startDisabled||busy} onPress={onStart}/>
    :<Button label={modelFailed?'Повторить анализ':'Запустить проверку'} disabled={startDisabled||busy} onPress={onStart}/>}
  </div></footer>;
}

function ScreenReviewFindings({findings}:{findings:ScreenFinding[]}){
 if(!findings.length)return null;
 return <section className="apollo-text-findings" aria-label="Замечания к экранам">
  {findings.map((finding,index)=><FindingCard key={finding.scopeNodeId+':'+index}
   title="Экран целиком" tone={finding.priority==='error'?'violation':'warning'} location={finding.scopeName}
   information={<><p>{finding.category}</p><ul className="apollo-text-review-sources">
    {finding.sources.map(source=><li key={source.path+':'+source.ruleId}><strong>{source.ruleId}</strong><p>{source.path}</p></li>)}
   </ul></>}>
   <div><strong>{finding.primaryGroup.label}</strong><div>{finding.message}</div></div>
  </FindingCard>)}
 </section>;
}

function CoverageNotice({reasons}:{reasons:string[]}){
 const [open,setOpen]=useState(false);
 if(!reasons.length)return null;
 return <>
  <div className="apollo-glyph26-banner apollo-text-coverage-plate">
   <span className="apollo-glyph26-banner-title" role="status">Проверка неполная</span>
   <SmallButton label="Подробнее" ariaLabel="Подробнее о неполной проверке" singleIcon={false}
    className="apollo-glyph26-banner-button" onPress={()=>setOpen(true)}/>
  </div>
  <Presence>{open&&<SkillDialog title="Проверка неполная" className="apollo-text-coverage-dialog" closeIcon={icons.close} onClose={()=>setOpen(false)}>
   <div className="apollo-text-coverage-details"><ul>{reasons.map(reason=><li key={reason}>{reason}</li>)}</ul></div>
  </SkillDialog>}</Presence>
 </>;
}

function CoverageNotes({notes}:{notes?:string[]}){
 if(!notes?.length)return null;
 return <ul className="design-check-note apollo-text-coverage-notes" aria-label="Исключения из проверки">
  {[...new Set(notes)].map(note=><li key={note}>{note}</li>)}
 </ul>;
}

function TextReviewContent({state,client,active,groups,screenFindings,unreadableScreens,canFocus,focus,canReplace,hasTarget,hasFindings}:{
 state:any;client:any;active:string;groups:any;screenFindings:ScreenFinding[];unreadableScreens:boolean;
 canFocus:(id:string)=>boolean;focus:(id:string)=>void;canReplace:(id:string)=>boolean;hasTarget:(id:string)=>boolean;hasFindings:boolean;
}){
 const texts=state.texts,result=texts.result,busy=state.busy||state.operation?.busy;
 const coverageGaps:Array<string>=result.coverageGaps??[];
 const panel=useRef<HTMLElement>(null);
 const message=state.error||(state.operation?.status==='error'?state.operation.message:'')||state.agentInput?.error||state.notice;
 const facts=new Map((texts.capture?.textReport?.facts?.texts??[]).map((fact:any)=>[fact.node.id,fact]));
 const rows=active==='unchecked'?groups.unchecked.map((row:any)=>({nodeId:row.nodeId,priority:'info',category:'Не проверено',message:row.reason,replacement:null,sources:[]})):groups[active];
 async function applyGroup(key:string){
  await client.replaceTextGroup(texts.runId,active,key);
  requestAnimationFrame(()=>{
   if(document.activeElement===document.body)panel.current?.focus({preventScroll:true});
  });
 }
 return <section ref={panel} className="apollo-text-results" id="text-review-panel" role={hasFindings?'tabpanel':undefined}
   aria-labelledby={hasFindings?'text-tab-'+active:undefined} tabIndex={hasFindings?0:-1}>
   {texts.stale&&<p className="design-check-note" role="status">Показан предыдущий результат. Повтори проверку текстов перед применением исправлений.</p>}
   {message&&<p className="design-check-note" role={state.error||state.operation?.status==='error'?'alert':'status'}>{message}</p>}
   <CoverageNotice reasons={[...new Set([...coverageGaps,...(unreadableScreens?['Часть замечаний к экранам недоступна.']:[])])]}/>
   <CoverageNotes notes={result.coverageNotes}/>
   {result.skillId==='ux-writer-v2'?<div className="apollo-text-groups">
    <ScreenReviewFindings findings={screenFindings}/>
    {groupedTextFindings(texts,rows).map((group:any)=>{
     const count=group.replacements.length;
     return <section key={group.key??'ungrouped'} className="apollo-text-group" aria-label={group.label}>
      {group.key&&<header className="apollo-text-group-header">
       <h3>{group.label}</h3>
       {count>0&&<SmallButton label={'Применить механические правки · '+count} singleIcon={false} disabled={busy}
        onPress={()=>void applyGroup(group.key)}/>}
      </header>}
      <TextReviewTable findings={group.findings} facts={group.findings.map((finding:any)=>facts.get(finding.nodeId)).filter(Boolean)}
       canFocus={canFocus} focus={focus} drafts={texts.drafts||{}} edit={(id,text)=>client.editText(id,text)}
       applied={texts.applied||{}} canEdit={!busy&&!texts.stale} canReplace={canReplace} replace={id=>void client.replaceTexts([id])}/>
     </section>;
    })}</div>
    :<LegacyTextFindings result={Object.assign({},result,{findings:groups[active]})} hasTarget={hasTarget} canFocus={canFocus} focus={focus}/>}
   {!hasFindings&&!coverageGaps.length&&!unreadableScreens&&<p className="design-check-note">Замечаний нет.</p>}
  </section>;
}

export function TextAudit({state,client,onStart,onStop,onClose,startDisabled,scopeName='',notice}:{
 state:any;client:any;onStart:()=>void;onStop:()=>void;onClose:()=>void;startDisabled:boolean;scopeName?:string;notice?:React.ReactNode;
}){
 const [selected,setSelected]=useState('errors');
 const [openedOperation]=useState(state.operation);
 const texts=state.texts,checking=state.busy&&state.kind==='texts',result=texts.result;
 const modelFailed = !checking && state.kind === 'texts' && state.attempts?.texts?.modelFailed === true;
 const appliedCount=Object.keys(texts.applied||{}).length;
 const successToast=state.operation!==openedOperation&&state.operation?.status==='success'&&!texts.stale&&appliedCount>0&&state.operation.message;
 const groups=textReviewGroups(result,texts.applied);
 const screens=screenTextReviewGroups(result,texts.capture?.textReport?.facts?.scopes);
 const counts=Object.fromEntries(textTabs.map(({id}:any)=>[id,groups[id].length+screens[id].length]));
 const active=counts[selected]?selected:textTabs.find((tab:any)=>counts[tab.id])?.id||'errors';
 const hasFindings=counts[active]>0;
 const showResults=!!result&&!checking&&!modelFailed,busy=state.busy||!!state.operation?.busy;
 const targets=new Map((texts.capture?.textTargets||[]).map((target:any)=>[target.nodeId,target.focusActionId]));
 const canFocus=(id:string)=>targets.has(id)&&!busy;
 const focus=(id:string)=>void client.focus(texts.runId,targets.get(id));
 const eligible=textReplacements(texts),eligibleTargets=new Set(eligible.map((row:any)=>row.focusActionId));
 const canReplace=(id:string)=>showResults&&!busy&&eligibleTargets.has(targets.get(id));
 const message=(state.error||state.operation?.message||state.agentInput?.error||state.notice);
 const checkedTexts=(texts.capture?.textReport?.facts?.texts?.length||0)-
  (result?.excludedTextCount||0);
 const success=showResults&&result.skillId==='ux-writer-v2'&&!hasFindings&&!screens.unreadable&&!texts.stale&&!busy&&checkedTexts>0
  &&result.coverageGaps?.length===0&&!(result.unverifiedTexts?.length)
  &&!state.error&&state.operation?.status!=='error'&&!state.agentInput?.error&&!state.notice;
 return <>
  <header className={'apollo-skill-header apollo-text-header'+(showResults&&hasFindings?' has-tabs':'')}>
   <h2 id="apollo-text-tool-title">Проверка текстов</h2>
   <button className="apollo-skill-close" type="button" aria-label="Закрыть проверку текстов" onClick={onClose}><img src={icons.close} alt="" /></button>
   {showResults&&hasFindings&&<TextReviewTabs counts={counts} active={active} onSelect={setSelected}/>}
  </header>
  {notice}
  {checking&&<p className="design-check-sr-only" role="status">{state.progress}</p>}
  {showResults&&!success?<TextReviewContent state={state} client={client} active={active} groups={groups} canFocus={canFocus} focus={focus}
   screenFindings={screens[active]} unreadableScreens={screens.unreadable}
   canReplace={canReplace} hasTarget={id=>targets.has(id)} hasFindings={hasFindings}/>:<div className="apollo-text-stage" aria-busy={checking}>
   <SkillStage idle={!checking} success={success} message={success?'Все ошибки исправлены':checking?state.progress||'Проверяем тексты…':<>Проверю орфографию, типографику<br/> и соответствие текстов правилам Альфа-Бизнеса</>}
    description={success?<><CoverageNotes notes={result.coverageNotes}/><p>Выбери новую область и запусти проверку</p></>:<p className="apollo-skill-scope-name" title={scopeName||undefined} role="status">{scopeName||(checking?'Выбранная область':'Выбери область и запусти проверку')}</p>} announce={!checking} />
   {message&&!checking&&!success&&<p className="apollo-text-stage-message" role={state.error?'alert':'status'}>{message}</p>}
  </div>}
  <TextReviewFooter checking={checking} stopping={!!state.stopping} showResults={showResults} modelFailed={modelFailed} startDisabled={startDisabled} busy={busy}
   onStart={onStart} onStop={onStop}/>
  <SkillDownloadMenu filesLabel="Файлы проверки текстов" actions={[
   {label:'Скачать отчёт',available:!!texts.result,onPress:()=>client.download('texts')},
   {label:'Исходный JSON',available:!!state.agentInput?.available,disabled:!!state.agentInput?.loading,onPress:()=>void client.downloadAgentInput()},
   {label:'Скачать диагностику',available:checking||!!state.attempts?.texts,onPress:()=>client.downloadTextDiagnostic()},
  ]}/>
  {showResults&&successToast&&<div className="apollo-text-toast"><AuditToast inline key={texts.runId+':'+appliedCount} message={successToast}/></div>}
 </>;
}

function LegacyTextFindings({result,hasTarget,canFocus,focus}:{result:any;hasTarget:(id:string)=>boolean;canFocus:(id:string)=>boolean;focus:(id:string)=>void}){
 return <>
  {result.findings.map((finding:any)=><FindingCard key={finding.id||finding.nodeId+':'+finding.title} title={finding.title||'Замечание к тексту'}
   tone={finding.priority==='error'?'violation':finding.priority==='allowed'?'current':'warning'} location={hasTarget(finding.nodeId)?<button type="button" data-finding-focus aria-label="Показать в макете" disabled={!canFocus(finding.nodeId)} onClick={()=>focus(finding.nodeId)}>{finding.nodeId}</button> : finding.nodeId||'Выбранная область'}
   information={<><p>{finding.observed||finding.message}</p>{finding.ruleId&&<p>{finding.ruleId}</p>}<details><summary>Доказательства и источники</summary><pre>{JSON.stringify(finding.evidence||finding.evidenceItems||[],null,2)}</pre></details></>}>
   <p>{finding.observed||finding.message}</p>{finding.recommendation&&<p>{finding.recommendation}</p>}
  </FindingCard>)}
  {result.responseMarkdown&&<MarkdownMessage text={result.responseMarkdown}/>}
  {!result.findings.length&&!result.responseMarkdown&&<p className="design-check-note">Агент не вернул замечаний. Полнота проверки не подтверждена.</p>}
 </>;
}
