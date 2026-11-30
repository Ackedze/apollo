import React,{createContext,useContext,useEffect,useRef,useState} from 'react';
const Gate=createContext({running:false,stopping:false,checks:[] as any[],request:(start:()=>void,skill?:any)=>start()});
export function useSkillCheckGate(skill:any){const gate=useContext(Gate);return {running:!gate.stopping&&(gate.running||gate.checks.some(check=>check!==skill&&check.busy())),stopping:gate.stopping,request:(start:()=>void)=>gate.request(start,skill)};}
export function SkillCheckGate({client,state,checks,children}:{client:any;state:any;checks:any[];children:React.ReactNode}){
 const pending=useRef<{start:()=>void;skill:any}|null>(null),[stopping,setStopping]=useState(false);
 const [,refresh]=useState(0);
 useEffect(()=>{const releases=checks.map(check=>check.subscribe(()=>refresh(value=>value+1)));return()=>releases.forEach(release=>release());},[checks]);
 const running=!!state?.busy&&!state.stopping&&!stopping;
 useEffect(()=>{
  if(!stopping)return;
  const task=pending.current;if(!task)return;
  task.skill?.refresh?.();
  const attempt=()=>{
   if(pending.current!==task||client?.busy())return;
   if(task.skill&&(!task.skill.getState().available||task.skill.busy()))return;
   pending.current=null;setStopping(false);task.start();
  };
  const releaseSkill=task.skill?.subscribe(attempt),releaseAudit=client?.subscribe(attempt);attempt();
  return()=>{releaseSkill?.();releaseAudit?.();};
 },[stopping,state?.busy,client]);
 function request(start:()=>void,skill:any){
  if(pending.current)return;
  pending.current={start,skill};setStopping(true);
  const current=client?.getState();
  for(const check of checks)if(check!==skill&&check.busy()){if(check.cancelCheck)check.cancelCheck();else if(check.cancel)void check.cancel();}
  if(current?.busy&&!current.stopping)client.stop();
 }
 return <Gate.Provider value={{running,stopping,checks,request}}>{children}</Gate.Provider>;
}
