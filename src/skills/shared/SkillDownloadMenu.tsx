import React, {useId, useLayoutEffect, useRef, useState} from 'react';
import {Button} from '../../design-check/v3/ui-app/components/Button';
import {OptionList} from '../../design-check/v3/ui-app/components/OptionList';
import {OptionListCell} from '../../design-check/v3/ui-app/components/OptionListCell';
import assets from './assets.json';
import './skill-download-menu.css';

type DownloadAction = {label:string;available:boolean;disabled?:boolean;onPress:()=>void};
type Props = {filesLabel?:string} & ({actions:DownloadAction[]} | {
 canReport:boolean;canInput:boolean;inputLoading:boolean;onReport:()=>void;onInput:()=>void;
 triggerLabel?:string;reportLabel?:string;inputLabel?:string;
});

function downloadOptions(props:Props) {
 const filesLabel=props.filesLabel??'Файлы проверки текстов';
 if('actions' in props){
  const actions=props.actions.filter(action=>action.available);
  const direct=actions.length===1?actions[0]:null;
  return {actions,direct,filesLabel,triggerLabel:direct?.label??'Скачать'};
 }
 return {filesLabel,direct:null,triggerLabel:props.triggerLabel??'Скачать диагностику',actions:[
  {label:props.reportLabel??'Скачать отчёт',disabled:!props.canReport,onPress:props.onReport},
  {label:props.inputLabel??'Исходный JSON',disabled:!props.canInput||props.inputLoading,onPress:props.onInput},
 ]};
}

export function SkillDownloadMenu(props:Props){
 const [open,setOpen]=useState(false),wrap=useRef<HTMLDivElement>(null),menu=useRef<HTMLDivElement>(null),id=useId();
 const {actions,direct,filesLabel,triggerLabel}=downloadOptions(props);
 const disabled=!actions.some(action=>!action.disabled);
 const menuButton=!direct;
 const expanded=menuButton?open&&!disabled:undefined;
 const close=(restoreFocus=false)=>{setOpen(false);if(restoreFocus)wrap.current?.querySelector<HTMLButtonElement>('button')?.focus();};
 const focusItem=(last=false)=>{
  const buttons=Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')||[]);
  buttons[last?buttons.length-1:0]?.focus();
 };
 useLayoutEffect(()=>{
  if(!open||disabled||direct)return;
  focusItem();
  const outside=(event:Event)=>{if(event.target instanceof Node&&!wrap.current?.contains(event.target))setOpen(false);};
  document.addEventListener('pointerdown',outside);document.addEventListener('focusin',outside);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);};
 },[open,disabled,direct]);
 return <div ref={wrap} className="apollo-skill-download-menu" onKeyDown={event=>{
  if(event.key==='Escape'&&open){event.preventDefault();event.stopPropagation();close(true);return;}
  if(disabled||direct||!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
  event.preventDefault();event.stopPropagation();
  if(!open){setOpen(true);requestAnimationFrame(()=>focusItem(event.key==='ArrowUp'||event.key==='End'));return;}
  const buttons=Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')||[]);
  if(!buttons.length)return;
  const index=buttons.indexOf(document.activeElement as HTMLButtonElement);
  const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowUp'?-1:1)+buttons.length)%buttons.length;
  buttons[next].focus();
 }}>
  <Button label={triggerLabel} singleIcon type="secondary" disabled={disabled} ariaExpanded={expanded} ariaControls={menuButton?id:undefined}
   icon={<img src={assets.download} width={24} height={24} alt=""/>} onPress={direct?()=>{close();direct.onPress();}:()=>setOpen(!open)}/>
  {open&&!disabled&&!direct&&<div ref={menu} id={id} className="apollo-skill-download-popup" role="group" aria-label={filesLabel}>
   <OptionList>
    {actions.map(action=><OptionListCell key={action.label} label={action.label} showLeadingIcon={false}
     disabled={action.disabled} onPress={()=>{close(true);action.onPress();}}/>)}
   </OptionList>
  </div>}
 </div>;
}
