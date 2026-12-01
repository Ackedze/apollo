import React,{useContext,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {SkillDialog,ExitContext} from '../shared/SkillDialog';
const icons=require('./control-assets.json');
const {pickerGroups,draftVariant,initialDraft,booleanProperties}=require('./choice-model');
const {createPropsMenu}=require('./props-menu');
const previews=require('./preview-assets.json');
const chevron=require('./control-assets.json')['chevron-down'];
const targetFamilies:any={'glassy:footer':'footer','9088:1598':'segmented','9085:2135':'toggle','9544:6958':'keyboard','9035:11864':'navbar','11270:808':'navbar','10241:1733':'tabbar','11417:3624':'alert','110611:33476':'result'};
export function TargetArt({family}:{family:any}){const src=previews[targetFamilies[family.id]]?.lg;return <div className={"apollo-glassur-component-preview"+(src?" has-art":"")} aria-hidden="true">{src&&<img src={src} alt=""/>}</div>;}
export function ComponentPicker({row,state,client,onClose}:{row:any;state:any;client:any;onClose:()=>void}){
 const [query,setQuery]=useState(''),search=useRef<HTMLInputElement>(null),options=useRef<HTMLDivElement>(null);
 const groups=useMemo(()=>pickerGroups(state.catalog,query),[state.catalog,query]);
 useLayoutEffect(()=>{if(options.current)options.current.scrollTop=0;},[query]);
 function choose(family:any,variant:any){const previous=state.catalog.targets.find((f:any)=>f.variants.some((v:any)=>v.key===row.targetKey));if(client.choose(row.id,variant.key,undefined,previous?.id===family.id?row.targetProperties||{}:{}))onClose();}
 return <SkillDialog title="Выбери компонент на Liquid Glass" namespace="apollo-glassur" closeIcon={icons.close} closeOnBackdrop focusDialog={false} className="apollo-glassur-picker" onClose={onClose}>
  <div className="apollo-glassur-search"><img src={icons.search} alt=""/><input ref={search} type="search" value={query} placeholder="Поиск по названию" aria-label="Поиск компонента" onChange={event=>setQuery(event.target.value)}/>{query&&<button type="button" aria-label="Очистить поиск" onClick={()=>{setQuery('');search.current?.focus();}}><img src={icons['search-clear']} alt=""/></button>}</div>
  <div ref={options} className="apollo-glassur-picker-options">{groups.map((group:any)=><React.Fragment key={group.name}><h3 className="apollo-glassur-option-heading">{group.name}<span className="apollo-glassur-count">{group.items.length}</span></h3>{group.items.map(({family,variant}:any)=><button type="button" key={variant.key} className={'apollo-glassur-choice'+(row.targetKey===variant.key?' is-selected':'')} aria-pressed={row.targetKey===variant.key} onClick={()=>choose(family,variant)}><TargetArt family={family}/><span className="apollo-glassur-option-copy"><span className="apollo-glassur-choice-name">{family.name}</span>{family.id==='10241:1733'&&<span className="apollo-glassur-choice-meta">{variant.properties['👻 Type']}</span>}</span>{row.targetKey===variant.key&&<span className="apollo-glassur-option-current" aria-hidden="true">✓</span>}</button>)}</React.Fragment>)}{!groups.length&&<p className="apollo-glassur-option-empty">Ничего не нашлось. Попробуй другое название.</p>}</div>
 </SkillDialog>;
}
export function ComponentProps({row,target,state,client,onClose}:{row:any;target:any;state:any;client:any;onClose:()=>void}){
 const family=target.family,[draft,setDraft]=useState<any>(()=>initialDraft(family,target.variant,row)),form=useRef<HTMLFormElement>(null),menus=useRef<any>(null),draftRef=useRef(draft);draftRef.current=draft;
 const {closing}=useContext(ExitContext);
 useLayoutEffect(()=>{const element=form.current;if(!element)return;menus.current=createPropsMenu({dialog:element.closest('dialog'),form:element,getDraft:()=>draftRef.current,onChange:(key:string,value:string)=>setDraft((previous:any)=>Object.assign({},previous,{[key]:value}))});return()=>menus.current?.destroy();},[]);
 useLayoutEffect(()=>{if(closing)menus.current?.close();},[closing]);
 const variant=draftVariant(family,draft),busy=!state.available||state.stale;
 return <SkillDialog title="Настройки компонента" namespace="apollo-glassur" closeIcon={icons.close} closeOnBackdrop focusDialog={false} className="apollo-glassur-props" onClose={onClose}>
  <form ref={form} className="apollo-glassur-variant-form" onSubmit={event=>event.preventDefault()}>{Object.entries(family.definitions).filter(([,definition]:any)=>['VARIANT','BOOLEAN'].includes(definition.type)).map(([key,definition]:any)=>{
   const name=key.replace(/#.*$/,'').replace(/^(?:👻|↳)\s*/,''),binary=definition.type==='BOOLEAN'||definition.variantOptions?.length===2&&definition.variantOptions.every((value:string)=>['True','False'].includes(value));
   const checked=definition.type==='BOOLEAN'?(key in draft?!!draft[key]:!!definition.defaultValue):(draft[key]??definition.defaultValue)==='True';
   return <div key={key} className="apollo-glassur-field"><span className="apollo-glassur-field-name">{name}</span>{binary?<button type="button" role="switch" className="apollo-glassur-prop-switch" aria-label={name} aria-checked={checked} onClick={()=>setDraft(Object.assign({},draft,{[key]:definition.type==='BOOLEAN'?!checked:checked?'False':'True'}))}/>:<button type="button" className="apollo-glassur-prop-select" aria-label={name} aria-haspopup="listbox" aria-expanded="false" onClick={event=>menus.current?.open(event.currentTarget,key,definition)} onKeyDown={event=>{if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();menus.current?.open(event.currentTarget,key,definition);}}}><span className="apollo-glassur-prop-select-value">{draft[key]??definition.defaultValue}</span><img src={chevron} alt=""/></button>}</div>;
  })}</form>
  <div className="apollo-glassur-dialog-actions"><button type="button" className="apollo-glassur-pill" disabled={busy} onClick={()=>client.openTarget(variant?.key||row.targetKey)}>Открыть в библиотеке</button><button type="button" className="apollo-glassur-pill is-primary" disabled={busy||!variant} title={variant?'':'Такого сочетания вариантов в библиотеке нет'} onClick={()=>{if(variant&&client.choose(row.id,variant.key,undefined,booleanProperties(family,draft)))onClose();}}>Применить</button></div>
 </SkillDialog>;
}
