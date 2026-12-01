import { layoutBounds, layoutViewport } from './window-layout';
import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {PickerButton} from './v3/ui-app/components/PickerButton';
import {OptionList} from './v3/ui-app/components/OptionList';
import {OptionListCell} from './v3/ui-app/components/OptionListCell';
import {OptionListHeader} from './v3/ui-app/components/OptionListHeader';
import styles from './v3/ui-app/components/TopSection.module.css';

const isPreviewColor=(color:unknown):color is string=>typeof color==='string'&&/^#[0-9a-f]{8}$/i.test(color);

export function FindingColorSwatch({color, describe = false}: {color?: string; describe?: boolean}) {
 if(!isPreviewColor(color))return null;
 const label=describe?`Фактический цвет ${color}`:undefined;
 return <span className="apollo-finding-color" role={describe?'img':undefined} aria-label={label} aria-hidden={describe?undefined:true} title={color}>
  <span style={{backgroundColor:color}}/>
 </span>;
}

export function FindingActionMenu({actions,label,disabled,onAction}:{actions:any[];label:string;disabled:boolean;onAction:(id:string)=>void}){
 const [open,setOpen]=useState(false),wrap=useRef<HTMLSpanElement>(null),menu=useRef<HTMLDivElement>(null);
 const groups=new Map<string,any[]>();
 for(const action of actions){const group=action.targetGroup||action.targetLibrary||'';if(!groups.has(group))groups.set(group,[]);groups.get(group)!.push(action);}
 const close=(focus=false)=>{setOpen(false);if(focus)wrap.current?.querySelector('button')?.focus();};
 const focusOption=(last=false)=>requestAnimationFrame(()=>{const buttons=menu.current?.querySelectorAll<HTMLButtonElement>('button');(last?buttons?.[buttons.length-1]:buttons?.[0])?.focus();});
 useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
 useLayoutEffect(()=>{
  const popup=menu.current,button=wrap.current?.querySelector('button');if(!open||disabled||!popup||!button)return;
  const viewport=layoutViewport(),bounds=layoutBounds(button,viewport.scale),width=Math.min(360,viewport.width-16),below=viewport.height-bounds.bottom-12,above=bounds.top-12;
  popup.style.width=width+'px';popup.style.maxHeight='228px';const height=layoutBounds(popup,viewport.scale).height,flip=height>below&&above>below;
  popup.style.left=Math.max(8,Math.min(bounds.right-width,viewport.width-width-8))+'px';popup.style.top=(flip?Math.max(8,bounds.top-Math.min(height,above)-4):bounds.bottom+4)+'px';popup.style.maxHeight=Math.max(40,Math.min(228,flip?above:below))+'px';
  const outside=(event:Event)=>{if(event.target instanceof Node&&!popup.contains(event.target)&&!wrap.current?.contains(event.target))close();};
  const resized=()=>close();document.addEventListener('pointerdown',outside);document.addEventListener('focusin',outside);document.addEventListener('scroll',outside,true);window.addEventListener('resize',resized);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);document.removeEventListener('scroll',outside,true);window.removeEventListener('resize',resized);};
 },[open,disabled]);
 return <span ref={wrap} className="apollo-finding-action-menu" onKeyDown={event=>{
  if(event.key==='Escape'&&open){event.preventDefault();event.stopPropagation();close(true);return;}
  if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key)||disabled)return;
  event.preventDefault();event.stopPropagation();
  if(!open){setOpen(true);focusOption(event.key==='ArrowUp'||event.key==='End');return;}
  const buttons=Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button')||[]);if(!buttons.length)return;
  const current=buttons.indexOf(document.activeElement as HTMLButtonElement),next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(current+(event.key==='ArrowUp'?-1:1)+buttons.length)%buttons.length;buttons[next].focus();
 }}>
  <PickerButton compact label={label} open={open} disabled={disabled} onPress={()=>{if(open)close();else{setOpen(true);focusOption();}}}/>
  {open&&!disabled&&createPortal(<div ref={menu} className={styles.pickerOverlay+' apollo-finding-action-popup'} role="group" aria-label={label==='Привязать'?'Привязать стиль или токен':'Выбрать исправление'}>
   <OptionList className={styles.pickerMenu}>{Array.from(groups,([group,items])=><React.Fragment key={group}>
    {group&&<OptionListHeader label={group}/>}
    {items.map(action=>{
     const hasColor=action.kind==='bind-variable'&&isPreviewColor(action.targetColor);
     return <OptionListCell key={action.id} label={action.targetName||action.label} showLeadingIcon={hasColor} leadingIcon={hasColor?<FindingColorSwatch color={action.targetColor}/>:undefined} onPress={()=>{if(disabled)return;close(true);onAction(action.id);}}/>;
    })}
   </React.Fragment>)}</OptionList>
  </div>,wrap.current?.closest('dialog')??document.body)}
 </span>;
}
