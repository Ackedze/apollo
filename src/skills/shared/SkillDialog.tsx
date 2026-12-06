import React, {createContext,useContext,useId,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
const {motion}=require('../reglyph/motion');
const {keepWords}=require('../reglyph/typography');
export const ExitContext=createContext({closing:false,finish:()=>{}});
export function Presence({children}:{children:React.ReactNode}) {
  const last=useRef<React.ReactNode>(null),[retained,setRetained]=useState(false);
  if(children)last.current=children;
  useLayoutEffect(()=>{if(children)setRetained(true);},[Boolean(children)]);
  if(!children && !retained)return null;
  return <ExitContext.Provider value={{closing:!children,finish:()=>{last.current=null;setRetained(false);}}}>{children || last.current}</ExitContext.Provider>;
}
export function SkillDialog({title,onClose,children,className='',workspace=false,namespace='apollo-reglyph',closeIcon,closeOnBackdrop=false,focusDialog=true}:{title:string;onClose:()=>void;children:React.ReactNode;className?:string;workspace?:boolean;namespace?:string;closeIcon:string;closeOnBackdrop?:boolean;focusDialog?:boolean}) {
  const ref=useRef<HTMLDialogElement>(null),titleId=useId();
  const {closing,finish}=useContext(ExitContext),fade=className.includes(namespace+'-image-dialog');
  useLayoutEffect(()=>{const opener=document.activeElement as HTMLElement|null,dialog=ref.current;dialog?.showModal();if(!workspace&&focusDialog)dialog?.focus({preventScroll:true});return()=>{dialog?.close();if(opener?.isConnected)opener.focus();};},[]);
  useLayoutEffect(()=>{
    const dialog=ref.current;if(!dialog)return;
    dialog.inert=closing;
    motion(dialog,closing?(fade?[{opacity:1},{opacity:0}]:[{opacity:1,transform:'translateY(0) scale(1)'},{opacity:0,transform:'translateY(8px) scale(.98)'}]):(fade?[{opacity:0},{opacity:1}]:[{opacity:0,transform:'translateY(12px) scale(.98)'},{opacity:1,transform:'translateY(0) scale(1)'}]),closing?160:220,closing?finish:undefined);
  },[closing]);
  return createPortal(<dialog ref={ref} tabIndex={-1} data-closing={closing} className={`apollo-skill-dialog ${namespace}-dialog ${namespace+(workspace?'-workspace':'-modal')} ${className}`} aria-labelledby={titleId} onClick={event=>{if(closeOnBackdrop&&!closing&&event.target===event.currentTarget){const bounds=event.currentTarget.getBoundingClientRect();if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)onClose();}}} onCancel={event=>{event.preventDefault();if(!closing)onClose();}}>
    <header className="apollo-skill-header"><h2 id={titleId}>{keepWords(title)}</h2><button type="button" className="apollo-skill-close" aria-label={`Закрыть: ${title}`} onClick={onClose}><img src={closeIcon} alt=""/></button></header>
    {children}
  </dialog>,document.body);
}
