'use strict';
// Glassur's dropdown positioning, keyboard handling and transitions, scoped to this dialog.
function createPropsMenu({dialog,form,getDraft,onChange}){
 const document=dialog.ownerDocument,window=document.defaultView,retired=new Set();let current=null;
 function animate(menu,opening,finish){
  menu.glassurMotion?.cancel();
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches||!menu.animate){finish?.();return;}
  const hidden={opacity:0,transform:'translateY(6px) scale(.98)'},visible={opacity:1,transform:'translateY(0) scale(1)'};
  const animation=menu.animate(opening?[hidden,visible]:[visible,hidden],{duration:opening?220:140,easing:'cubic-bezier(.2,.7,.2,1)'});
  menu.glassurMotion=animation;animation.onfinish=()=>{menu.glassurMotion=null;finish?.();};
 }
 function close(focus=false){if(!current)return;const {menu,trigger}=current;current=null;retired.add(menu);menu.removeAttribute('id');menu.setAttribute('aria-hidden','true');menu.inert=true;menu.style.pointerEvents='none';animate(menu,false,()=>{retired.delete(menu);menu.remove();});trigger.setAttribute('aria-expanded','false');if(focus&&trigger.isConnected)trigger.focus();}
 function open(trigger,key,definition){
  if(current?.trigger===trigger){close();return;}close();
  const menu=document.createElement('div');menu.className='apollo-glassur-prop-menu';menu.id='apollo-glassur-props-options';menu.setAttribute('role','listbox');menu.setAttribute('aria-label',trigger.getAttribute('aria-label'));trigger.setAttribute('aria-expanded','true');trigger.setAttribute('aria-controls',menu.id);
  const options=definition.variantOptions.map(value=>{const option=document.createElement('button');option.type='button';option.className='apollo-glassur-scenario-option';option.textContent=value;option.setAttribute('role','option');option.setAttribute('aria-selected',String(value===getDraft()[key]));option.onclick=()=>{onChange(key,value);close(true);};menu.append(option);return option;});
  dialog.append(menu);current={menu,trigger};
  const zoom=parseFloat(window.getComputedStyle(document.documentElement).zoom)||1,box=trigger.getBoundingClientRect(),dialogBox=dialog.getBoundingClientRect();
  const width=Math.min(Math.max(box.width/zoom,menu.offsetWidth,240),dialog.clientWidth-32);menu.style.width=width+'px';menu.style.left=Math.max(16,Math.min((box.right-dialogBox.left)/zoom-width,dialog.clientWidth-width-16))+'px';
  const below=(box.bottom-dialogBox.top)/zoom+8,available=(window.innerHeight-box.bottom)/zoom-16;
  menu.style.top=(available>=Math.min(menu.scrollHeight,280)?below:(box.top-dialogBox.top)/zoom-Math.min(menu.scrollHeight,280)-8)+'px';menu.style.transformOrigin=available>=Math.min(menu.scrollHeight,280)?'top right':'bottom right';animate(menu,true);
  menu.onkeydown=event=>{const index=options.indexOf(document.activeElement);if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();options[event.key==='Home'?0:event.key==='End'?options.length-1:(index+(event.key==='ArrowUp'?-1:1)+options.length)%options.length].focus();}else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);}else if(event.key==='Tab')close(true);};
  (options.find(option=>option.getAttribute('aria-selected')==='true')||options[0])?.focus();
 }
 const outside=event=>{if(current&&!current.menu.contains(event.target)&&!current.trigger.contains(event.target))close();},dismiss=()=>close();
 document.addEventListener('pointerdown',outside);form.addEventListener('scroll',dismiss);window.addEventListener('resize',dismiss);
 return {open,close,destroy(){document.removeEventListener('pointerdown',outside);form.removeEventListener('scroll',dismiss);window.removeEventListener('resize',dismiss);if(current){current.menu.glassurMotion?.cancel();current.trigger.setAttribute('aria-expanded','false');current.menu.remove();current=null;}for(const menu of retired){menu.glassurMotion?.cancel();menu.remove();}retired.clear();}};
}
module.exports={createPropsMenu};
