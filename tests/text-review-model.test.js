const test=require('node:test'),assert=require('node:assert/strict');
const {textReviewGroups,screenTextReviewGroups,groupedTextFindings,textReplacements,safeReplacement}=require('../src/v3-audit/text-review-model');
const {command,BRIDGE}=require('../src/v3-audit/transport');
test('text groups use explicit layer coverage, never generic gaps or intentional skips',()=>{
 const error={nodeId:'error',priority:'error'},warning={nodeId:'warning',priority:'warning'},info={nodeId:'question',priority:'info'};
 const unchecked={nodeId:'stub',reason:'Заглушка вместо текста — не проверялась'};
 assert.deepEqual(textReviewGroups({findings:[error,warning,info],unverifiedTexts:[unchecked,unchecked,{nodeId:'error',reason:'Заглушка'}],coverageGaps:['Не прочитано правило'],excludedTextCount:20}),{errors:[error,warning],clarifications:[info],unchecked:[unchecked]});
 assert.deepEqual(textReviewGroups({findings:[info],coverageGaps:['Общее сообщение']}),{errors:[],clarifications:[info],unchecked:[]});
 assert.deepEqual(textReviewGroups({findings:[{nodeId:'stub',priority:'info'}],unverifiedTexts:[unchecked]}),{errors:[],clarifications:[],unchecked:[unchecked]});
 assert.deepEqual(Object.values(textReviewGroups(null)).map(items=>items.length),[0,0,0]);
});
function texts(){return{capture:{mutationAvailable:true,textTargets:[{nodeId:'text;deep:1',focusActionId:'v3-focus-0'}],textReport:{facts:{texts:[{node:{id:'text;deep:1'},text:'Для кого'}]}}},result:{findings:[{nodeId:'text;deep:1',replacement:'Для\u00a0кого'}]},drafts:{}};}
test('replacement uses native-owned targets, exact editable Unicode and eligible empty strings',()=>{
 const state=texts();assert.deepEqual(textReplacements(state),[{focusActionId:'v3-focus-0',before:'Для кого',after:'Для\u00a0кого'}]);
 state.drafts['text;deep:1']='';assert.equal(textReplacements(state)[0].after,'');
 state.drafts['text;deep:1']='Для кого';assert.deepEqual(textReplacements(state),[]);
 state.drafts['text;deep:1']='Для\u202fкого – 🧑';assert.equal(textReplacements(state)[0].after,'Для\u202fкого – 🧑');
 state.stale=true;assert.deepEqual(textReplacements(state),[]);state.stale=false;state.capture.mutationAvailable=false;assert.deepEqual(textReplacements(state),[]);
});
test('strict text command rejects arbitrary IDs, duplicate targets, extra keys, unsafe or huge values',()=>{
 const row={focusActionId:'v3-focus-0',before:'Для кого',after:'Для\u00a0кого'};
 const payload=rows=>({type:'v3-audit-text-replace',schemaVersion:BRIDGE,requestId:'replace',runId:'run',replacements:rows});
 assert(command(payload([row])));assert(command(payload([{...row,after:''}])));
 for(const rows of [[],[row,row],[{...row,nodeId:'arbitrary'}],[{...row,focusActionId:'text;deep:1'}],[{...row,after:'bad\u0000'}],[{...row,after:'bad\ud800'}],[{...row,after:'x'.repeat(2000001)}]])assert.equal(command(payload(rows)),false);
 assert.equal(command({...payload([row]),rootIds:['root']}),false);
 assert(safeReplacement('Для\u00a0кого\u202f–\n👩🏽‍💻\t'));
 assert.equal(safeReplacement('x\u009f'),false);
});

test('confirmed completed targets disappear from groups and pending replacement payloads, including empty text',()=>{
 const state=texts();state.result.findings[0].priority='warning';state.result.unverifiedTexts=[{nodeId:'skipped',reason:'Заглушка'}];
 state.applied={'text;deep:1':''};const groups=textReviewGroups(state.result,state.applied);
 assert.equal(groups.errors.length,0);assert.equal(groups.unchecked.length,1);assert.deepEqual(textReplacements(state),[]);
 assert.equal(state.result.findings.length,1);assert.equal(state.capture.textReport.facts.texts[0].text,'Для кого');
});

const operations=['collapse-inner-spaces','nbsp-after-short-word'];
const refs=[['Zebra','rule'],['[Title]','alpha'],['[Title]','bravo']];
const key=(channel='ab',rules=refs,ids=operations)=>JSON.stringify(['uxw.group.v1',channel,rules,ids]);
function prepared(rows){
 const state=texts();
 state.capture.textReport.scan={channel:'MobileWeb'};
 state.result={skillId:'ux-writer-v2',findings:rows.map((row,index)=>Object.assign({
  nodeId:'node'+index,category:'Типографика',priority:'warning',sources:refs.map(([path,ruleId])=>({path,ruleId})),
  groupKey:key(),operationIds:operations,replacement:'До\u00a0оплаты '+index,bulkApplicable:true,
 },row))};
 state.capture.textTargets=rows.map((_,index)=>({nodeId:'node'+index,focusActionId:'v3-focus-'+index}));
 state.capture.textReport.facts.texts=rows.map((_,index)=>({node:{id:'node'+index},text:'До оплаты  '+index}));
 return state;
}
const groupsFor=state=>groupedTextFindings(state,textReviewGroups(state.result,state.applied).errors);

test('original presentation groups use the supplied label and keep mechanical eligibility per layer',()=>{
 const primaryGroup={id:'shared-editorial-rule',label:'Группировка редакции'};
 const groupKey=JSON.stringify(['uxw.primary.v1',primaryGroup.id]);
 const state=prepared([
  {primaryGroup,groupKey,operationIds:['nbsp-after-short-word']},
  {primaryGroup,groupKey,operationIds:['collapse-inner-spaces'],bulkApplicable:false},
  {primaryGroup,groupKey,operationIds:['collapse-inner-spaces']},
  {primaryGroup,groupKey,operationIds:undefined},
  {primaryGroup,groupKey:'unrecognized-key'},
 ]);
 state.capture.textTargets=state.capture.textTargets.filter(row=>row.nodeId!=='node2');
 const [group,fallback]=groupsFor(state);
 assert.equal(group.label,primaryGroup.label);
 assert.equal(group.findings.length,4);
 assert.deepEqual(group.replacements,[{focusActionId:'v3-focus-0',before:'До оплаты  0',after:'До оплаты 0'}]);
 assert.equal(textReplacements(state,['node1']).length,1);
 assert.equal(fallback.key,null);
 assert.deepEqual(fallback.replacements,[]);
 state.stale=true;
 assert.deepEqual(groupsFor(state)[0].replacements,[]);
});

test('screen findings stay in known scope and remain outside layer targets and replacement groups',()=>{
 const row={targetKind:'screen',scopeNodeId:'root',priority:'warning',category:'Редполитика',
  primaryGroup:{id:'scope-group',label:'Согласованность экрана'},message:'Названия расходятся.',
  sources:[{path:'SKILL.md',ruleId:'Согласованность'}],bulkApplicable:false};
 const result={skillId:'ux-writer-v2',findings:[],screenFindings:[row,
  {...row,scopeNodeId:'unknown'}, {...row,replacement:'Недопустимо'}]};
 const groups=screenTextReviewGroups(result,[{nodeId:'root',name:'Оплата'}]);
 assert.deepEqual(groups.errors,[{scopeNodeId:'root',scopeName:'Оплата',primaryGroup:row.primaryGroup,
  priority:'warning',category:row.category,message:row.message,sources:row.sources}]);
 assert.equal(groups.unreadable,true);
 assert.deepEqual(textReviewGroups(result).errors,[]);
 assert.deepEqual(textReplacements({result,capture:{mutationAvailable:true,textTargets:[]}}),[]);
 assert.equal(screenTextReviewGroups({skillId:'ux-writer-v2'},[]).unreadable,false);
});

test('canonical group ignores source order, duplicate source citations, priority and label, and keeps distinct native afters',()=>{
 const state=prepared([{},{
  priority:'error',category:'Другой заголовок',groupLabel:'Переименование',
  sources:[refs[2],refs[0],refs[0],refs[1]].map(([path,ruleId])=>({path,ruleId})),operationIds:operations.slice().reverse(),
 }]);
 state.result.findings.reverse();
 const groups=groupsFor(state);
 assert.equal(groups.length,1);
 assert.equal(groups[0].key,key());
 assert.deepEqual(groups[0].replacements,[
  {focusActionId:'v3-focus-1',before:'До оплаты  1',after:'До\u00a0оплаты 1'},
  {focusActionId:'v3-focus-0',before:'До оплаты  0',after:'До\u00a0оплаты 0'},
 ]);
});

test('findings with distinct rules and operations stay separate, and a mismatched channel disables all batch options',()=>{
 const otherRef=[['Other','rule']];
 const state=prepared([{},{
  groupKey:key('ab',otherRef),sources:[{path:'Other',ruleId:'rule'}],
 },{groupKey:key('ab',refs,['other-autofix']),operationIds:['other-autofix']},
  {groupKey:key('abm')},{groupKey:undefined},{groupKey:key('ab',refs,[]),operationIds:[]},
  {operationIds:['collapse-inner-spaces','collapse-inner-spaces','nbsp-after-short-word']},
 ]);
 assert.deepEqual(groupsFor(state).map(group=>[group.key,group.replacements.length]),[
  [key(),1],[key('ab',otherRef),1],[key('ab',refs,['other-autofix']),0],[null,0],[key('ab',refs,[]),0],
 ]);
 assert.equal(groupsFor(state).find(group=>group.key===null).findings.length,3);
 state.capture.textReport.scan.channel='iOS';
 assert.deepEqual(groupsFor(state).map(group=>[group.key,group.replacements.length]),[[null,0],[key('abm'),1]]);
});

test('batch excludes manual drafts, unverified layers, contextual proposals, missing native targets and unproven changes',()=>{
 const state=prepared([{}, {bulkApplicable:false}, {}, {}, {replacement:null}, {}, {replacement:'bad\u0000'}]);
 state.drafts.node2='До\u202fоплаты 2';
 state.result.unverifiedTexts=[{nodeId:'node3',reason:'Неполный снимок'}];
 state.capture.textTargets=state.capture.textTargets.filter(row=>row.nodeId!=='node5');
 assert.equal(groupsFor(state)[0].findings.length,7);
 assert.deepEqual(groupsFor(state)[0].replacements,[{focusActionId:'v3-focus-0',before:'До оплаты  0',after:'До\u00a0оплаты 0'}]);
 assert.equal(textReplacements(state,['node1']).length,1);
 assert.equal(textReplacements(state,['node2'])[0].after,'До\u202fоплаты 2');
 state.stale=true;
 assert.equal(groupsFor(state)[0].replacements.length,0);
});
