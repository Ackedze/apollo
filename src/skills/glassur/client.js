'use strict';
const SCHEMA='apollo.glassur.v1';
function createGlassurClient({send,isBusy=()=>false,onChange=()=>{},catalog={targets:[]}}){
 let revision=0,sequence=0,active=null,context=null;
 let state={progress:null,status:'idle',supported:false,available:false,pending:false,rows:[],catalog,error:'',errorOperation:'',stale:false,confirmation:null,result:null,unreadable:0,notice:'',selectionDecision:null};
 const listeners=new Set();
 function emit(patch){state=Object.assign({},state,patch);for(const listener of listeners)listener();onChange();}
 function refresh(){const available=state.supported&&!active&&!isBusy();if(available!==state.available)emit({available});}
 function setContext(value){if(context&&context.channelId===value.channelId&&context.pickerLabel===value.pickerLabel)return;
  context=Object.assign({},value);revision++;send({type:'glassur-context',schemaVersion:SCHEMA,revision,context});
  emit({notice:'',selectionDecision:null,progress:null,status:'idle',supported:value.pickerLabel==='iOS',available:value.pickerLabel==='iOS'&&!active&&!isBusy(),rows:[],error:'',errorOperation:'',stale:false,confirmation:null,result:null,unreadable:0});
 }
 function request(operation,payload={}){
  if(active||isBusy()||!state.supported){emit({error:!state.supported?'Выбери iOS.':operation==='selection-decision'?'Дождись завершения текущей операции Apollo и повтори выбор.':'Дождись завершения текущей операции Apollo.',errorOperation:operation});refresh();return false;}
  const requestId='glassur-'+(++sequence);active={requestId,operation,revision,decision:payload.decision,confirmation:state.confirmation};
  emit({pending:true,available:false,error:'',errorOperation:''});
  if(operation==='selection-decision')emit({confirmation:null,selectionDecision:payload.decision});
  if(['scan','review'].includes(operation))emit({status:'scanning',progress:null,rows:[],result:null,confirmation:null,stale:false,unreadable:0});
  if(operation==='replace')emit({status:'replacing',result:null});
  try{send({type:'glassur-request',schemaVersion:SCHEMA,revision,requestId,operation,payload});}
  catch(error){active=null;emit({pending:false,status:'error',error:error.message});refresh();}
  return true;
 }
 function accept(message){
  if(!['glassur-event','glassur-result'].includes(message?.type))return false;
  if(message.schemaVersion!==SCHEMA)return true;
  const owned=active?.requestId===message.requestId&&active.revision===message.revision;
  if(message.type==='glassur-result'){
   if(!owned)return true;const job=active;active=null;
   if(message.revision===revision)emit({pending:false,...(message.error?{error:message.error,errorOperation:job.operation,status:['scan','review','replace'].includes(job.operation)?'error':state.status}:{})});else emit({pending:false});
   if(job.operation==='selection-decision'&&job.revision===revision)emit({selectionDecision:null,...(message.error&&job.decision==='stay'&&!state.confirmation?{confirmation:job.confirmation}:{}),...(message.error&&job.decision==='switch'?{status:'error'}:{})});
   refresh();return true;
  }
  if(message.revision!==revision||!owned&&message.requestId!==null)return true;
  const event=message.event;if(!event)return true;
  if(event.type==='selection-confirmation')emit({confirmation:event,stale:true});
  else if(event.type==='stale')emit({stale:true,error:'Макет изменился. Повтори проверку.'});
  else if(event.type==='selection-restored')emit({confirmation:null,stale:false,error:'',errorOperation:''});
  else if(event.type==='notice')emit({notice:event.message});
  else if(!owned)return true;
  else if(event.type==='scanning')emit({status:'scanning',progress:null,rows:[],result:null,stale:false,confirmation:null,notice:''});
  else if(event.type==='progress'&&active.operation!=='replace'&&state.status==='scanning'&&Number.isSafeInteger(event.visited)&&event.visited>=0)emit({progress:{visited:event.visited}});
  else if(event.type==='catalog')emit({catalog:event.catalog});
  else if(event.type==='scan-result')emit({status:'preview',rows:event.rows,unreadable:event.unreadable??state.unreadable,stale:false});
  else if(event.type==='replacing')emit({status:'replacing'});
  else if(event.type==='done')emit({status:'done',rows:event.rows,result:event});
  else if(event.type==='reset')emit({status:'idle',progress:null,rows:[],result:null,stale:false,confirmation:null,notice:''});
  else if(event.type==='error')emit({error:event.message,errorOperation:event.operation,status:['scan','review','replace'].includes(event.operation)?'error':state.status});
  return true;
 }
 return {subscribe:listener=>{listeners.add(listener);return()=>listeners.delete(listener);},getState:()=>state,setContext,refresh,accept,busy:()=>!!active,
  cancelCheck(){if(!active||!['scan','review','choose'].includes(active.operation))return false;revision++;send({type:'glassur-context',schemaVersion:SCHEMA,revision,context});emit({status:'idle',rows:[],result:null,progress:null,confirmation:null,stale:false,error:'',errorOperation:''});return true;},
  openReview:runId=>typeof runId==='string'&&/^[a-zA-Z0-9:_-]{1,160}$/.test(runId)&&request('review',{runId}),start:()=>request('scan'),reset:()=>request('reset'),choose:(id,key,manual,properties)=>request('choose',{id,key,manual,properties}),replace:()=>!state.stale&&request('replace'),
  focus:id=>!state.stale&&request('focus',{id}),openTarget:key=>request('open-target',{key}),decideSelection:decision=>request('selection-decision',{decision,token:state.confirmation?.token}),back:()=>emit({status:'preview',error:'',errorOperation:''})};
}
module.exports={createGlassurClient,SCHEMA};
