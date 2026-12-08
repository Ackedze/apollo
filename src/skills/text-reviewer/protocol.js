const WIRE = 'apollo.text-reviewer.v1';
const WIRE_V2 = 'apollo.text-reviewer.v2';
const WIRE_V3 = 'apollo.text-reviewer.v3';
const WIRE_V4 = 'apollo.text-reviewer.v4';
const ORIGINAL_NATIVE_TIMEOUT = 135_000;
const NS = 'neuroredakciya';
const LABELS = {
  task_type:'Тип задачи', origin:'Откуда приходит пользователь', goal:'Цель бизнеса', action:'Целевое действие',
  required_copy:'Что тексты обязаны донести', entry:'Точка входа', scenario:'Сценарий по экранам', job:'Джоба пользователя',
  sensitivity:'Чувствительные места', states:'Корнер-кейсы', mechanics:'Как работает фича', out_of_scope:'Не входит в эту итерацию',
  substitutions:'Подстановки',
};
const REQUIRED = ['task_type','origin','goal','action','required_copy'];
const PASSPORT_TEXT_MAX = 1200;
const TYPE = 'apollo-text-review';
const clean = value => typeof value === 'string' ? value.replace(/\s+/gu,' ').trim() : '';
const labels = new Map(Object.entries(LABELS).map(([key,label]) => [label,key]));
labels.set('Новая фича или доработка','task_type');
labels.set('Откуда приходит пользователь и что видел до флоу','origin');
const fieldForLabel = label => labels.get(clean(label));

function clarificationFields(context,reasons = []) {
  if (!context?.passportRevision || !['ready','incomplete'].includes(context.status)) return [];
  const fields = new Set(context.status === 'incomplete' ? context.missing?.map(fieldForLabel) : []);
  for (const reason of reasons) {
    if (reason.kind.startsWith('passport_field_')) fields.add(reason.kind.slice('passport_field_'.length));
  }
  const questions = REQUIRED.filter(field => fields.has(field)).map(field => ({field,label:LABELS[field]}));
  if (reasons.some(reason => reason.kind === 'brief_insufficient')) {
    questions.push({field:'scenario',label:'Уточнение к паспорту'});
  }
  return questions;
}

function clarificationText(value) {
  const text = clean(value);
  return text.length <= PASSPORT_TEXT_MAX && !/[\u0000-\u001f\u007f]/u.test(text) &&
    !/^(?:Нужно заполнить(?:\s|$)|Не указано$)/iu.test(text) ? text : '';
}
const VERDICTS = {'fast-track':'Fast-track',classic:'Классический процесс',incomplete:'Проверка неполная'};
const RECOMMENDATIONS = {fast_track_candidate:'Кандидат на fast-track',classic:'Классическое ревью',stopped:'Ревью остановлено'};
const DECISIONS = {pending:'Ждёт решения редактора',legacy_unconfirmed:'Решение редактора не подтверждено'};
const READINESS = {text_only:'Достаточно правок текстом',mixed:'Нужны правки текста и дизайна',requires_design_product:'Нужны изменения дизайна или продукта',unknown:'Готовность пока не определена'};
const GATE_LABELS = {passport:'Паспорт задачи',flow:'Переходы между экранами',uxWriter:'Проверка текстов',criticalTexts:'Критичные тексты'};
const SIGNALS = {red:'Важно',yellow:'Рекомендация',green:'Удачное решение',info:'Уточнить'};
const HOW = {text:'Текстом',design:'Нужна правка флоу',question:'Нужно уточнить',none:''};
const CHANGES = {'as-recommended':'По рекомендации','own-way':'По-своему',repeat:'Не исправлено',dropped:'Элемент удалён',unverified:'Не подтверждено'};
const COVERAGE = {covered:'Донесено',late:'Донесено поздно',missing:'Не донесено',unknown:'Не подтверждено'};
const branded = (value,values) => typeof value === 'string' && Object.prototype.hasOwnProperty.call(values,value);
const string = (value,max = 1200) => typeof value === 'string' && value.length <= max && !value.includes('\0');
const array = (items,max,test) => Array.isArray(items) && items.length <= max && items.every(test);
const positive = value => Number.isSafeInteger(value) && value > 0;
const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value,key));
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = value => typeof value === 'string' && /^[A-Za-z0-9:;_-]{1,160}$/.test(value);
const compare = (a,b) => a === b ? 0 : a < b ? -1 : 1;
const scopeKeys = ['fileKey','pageId','screenIds','scopeRevision'];

function scopeValid(scope) {
  return !!(exact(scope,scopeKeys) && (scope.fileKey === null || id(scope.fileKey)) && id(scope.pageId) &&
    Array.isArray(scope.screenIds) && scope.screenIds.length > 0 && scope.screenIds.every(id) &&
    scope.screenIds.every((value,index) => !index || scope.screenIds[index-1] < value) && sha(scope.scopeRevision));
}

function reviewScope(capture, platform, hash, capturedFacts) {
  if (!['ab','abm'].includes(platform) || !capture?.rawReviewTexts) return null;
  const screenIds = capture.screenIds.slice().sort(), seen = new Set(), rows = [];
  if (!screenIds.length) return null;
  let chars = 0;
  for (const screenId of screenIds) {
    const layerTexts = capture.rawReviewTexts.get(screenId);
    if (!Array.isArray(layerTexts)) return null;
    for (const [nodeId,characters] of layerTexts.slice().sort((a,b) => compare(a[0],b[0]))) {
      if (!id(nodeId) || seen.has(nodeId) || typeof characters !== 'string' || characters.length > 1200) return null;
      chars += characters.length;
      if (chars > 36000) return null;
      seen.add(nodeId); rows.push([screenId,nodeId,characters]);
    }
  }
  if (capturedFacts) {
    const facts = capturedFacts.filter(fact => fact.effectiveOpacity !== 0 && typeof fact.text === 'string' && fact.text.trim());
    const byId = new Map(facts.map(fact => [fact.node.id,fact.text]));
    if (facts.length !== rows.length || byId.size !== rows.length ||
        rows.some(([,nodeId,characters]) => byId.get(nodeId) !== characters)) return null;
  }
  const fileKey = capture.fileKey || null, pageId = capture.page.id;
  return {fileKey,pageId,screenIds,scopeRevision:hash([platform,screenIds,rows])};
}

function uxWriterEvidence(texts, scope, releaseId, platform) {
  const result = texts?.result, proof = texts?.reviewScope;
  if (result?.skillId !== 'ux-writer-v2' || !scopeValid(proof) || !proof.fileKey || !scopeValid(scope) ||
      !scope.fileKey || !sha(releaseId) || !sha(result.releaseId) || !/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(result.skillVersion || '') ||
      !id(texts.remoteRunId) || !Array.isArray(result.findings) ||
      result.findings.some(finding => !['error','warning','info'].includes(finding?.priority))) return null;
  const required = result.findings.filter(row => row.priority === 'error' || row.priority === 'warning').length;
  const facts = texts.capture?.textReport?.facts, scopes = facts?.scopes;
  const coverage = Array.isArray(result.coverageGaps) && Array.isArray(result.unverifiedTexts) &&
    !result.coverageGaps.length && !result.unverifiedTexts.length && !result.excludedTextCount && !result.unresolvedExclusionCount &&
    facts?.texts?.some(fact => fact.effectiveOpacity !== 0 && typeof fact.text === 'string' && fact.text.trim()) &&
    Array.isArray(scopes) && scopes.length > 0 && scopes.every(row => row.overlay === false) ? 'complete' : 'partial';
  const sameScope = proof.fileKey === scope.fileKey && proof.pageId === scope.pageId &&
    texts.platform === platform && JSON.stringify(proof.screenIds) === JSON.stringify(scope.screenIds);
  const freshness = !sameScope || result.releaseId !== releaseId ? 'mismatch' :
    texts.stale || Object.keys(texts.applied || {}).length || proof.scopeRevision !== scope.scopeRevision ? 'stale' : 'current';
  return {runState:'completed',runId:texts.remoteRunId,coverage,freshness,
    outcome:required ? 'corrections_required' : coverage === 'complete' ? 'passed' : 'unknown',
    unresolvedRequiredCount:required,pin:Object.assign({},proof,{releaseId:result.releaseId,skillVersion:result.skillVersion})};
}

function historyValid(history, screens) {
  const belongs = id => screens.has(id);
  const v2 = history?.version === 2;
  return (history?.version === 1 || v2 && exact(history,['version','run','open','runs','stats']) &&
    exact(history.stats,['given','asRecommended','ownWay','dropped'])) && positive(history.run) &&
    array(history.open,60,f => f && /^[a-f0-9]{24}$/.test(f.id) && belongs(f.screenId) && (f.nodeId === null || string(f.nodeId,160)) &&
      string(f.ruleId,80) && string(f.issue,1000) && (f.variant === null || string(f.variant)) && positive(f.firstRun) && f.firstRun <= history.run && typeof f.repeat === 'boolean') &&
    array(history.runs,10,v2 ? historyRowValid : legacyHistoryRow) &&
    historyEntry(history.runs[history.runs.length-1])?.run === history.run &&
    ['given','asRecommended','ownWay','dropped'].every(key => nonnegative(history.stats?.[key]));
}

function legacyHistoryRow(row) {
  return row && positive(row.run) && string(row.date,32) && branded(row.verdict,VERDICTS) && string(row.model,140) && string(row.version,35);
}
const pendingDecision = decision => exact(decision,['status']) && decision.status === 'pending';
function reasonsValid(reasons) {
  return array(reasons,40,reason => exact(reason,['kind','message']) && /^[a-z][a-z0-9_]{0,79}$/.test(reason.kind) &&
    string(reason.message,500) && !!reason.message.trim());
}
function recommendationValid(value,statuses) {
  return exact(value,['status','reasons']) && statuses.includes(value.status) && reasonsValid(value.reasons) &&
    (value.status === 'fast_track_candidate' ? !value.reasons.length : value.reasons.length > 0);
}
function readinessValid(value) {
  return exact(value,['status','basis']) && branded(value.status,READINESS) &&
    ['complete','partial','none'].includes(value.basis);
}
const readinessLabel = value => value?.status === 'text_only' && value.basis === 'partial'
  ? 'В проверенной части достаточно правок текстом' : READINESS[value?.status];
const stopped = value => value?.schemaVersion === WIRE_V2 && value.recommendation?.status === 'stopped';
function historyEntry(row) { return row?.kind === 'legacy' ? row.value : row; }
function historyRowValid(row) {
  if (row?.kind === 'legacy') return exact(row,['kind','value','editorDecision']) && legacyHistoryRow(row.value) &&
    exact(row.value,['run','date','verdict','model','version']) &&
    exact(row.editorDecision,['status']) && row.editorDecision.status === 'legacy_unconfirmed';
  return exact(row,['kind','run','date','model','version','reviewRevision','readiness','recommendation','editorDecision']) &&
    row.kind === 'reviewed' && positive(row.run) && string(row.date,32) && string(row.model,140) && string(row.version,35) &&
    sha(row.reviewRevision) && readinessValid(row.readiness) && recommendationValid(row.recommendation,['classic','fast_track_candidate']) &&
    pendingDecision(row.editorDecision);
}
function historyLabel(row) {
  if (row.kind === 'reviewed') return RECOMMENDATIONS[row.recommendation.status]+' · '+DECISIONS[row.editorDecision.status];
  const entry = historyEntry(row), label = VERDICTS[entry.verdict];
  return row.kind === 'legacy' ? label+' · '+DECISIONS.legacy_unconfirmed : label;
}
function historyExtends(prior,current,hash) {
  const before = (prior?.runs || []).slice(-9);
  const retained = current.runs.slice(0,-1);
  if (before.length !== retained.length || prior && Object.keys(prior.stats).some(key => current.stats[key] < prior.stats[key])) return false;
  return before.every((row,index) => prior.version === 1
    ? retained[index].kind === 'legacy' && hash(row) === hash(historyEntry(retained[index]))
    : hash(row) === hash(retained[index]));
}
const passedGate = status => status === 'passed';
const gatesValid = gates => exact(gates,Object.keys(GATE_LABELS)) && Object.values(gates).every(gate=>
  exact(gate,['status','reasons']) && ['passed','blocked','unknown'].includes(gate.status) && reasonsValid(gate.reasons));
function routingValid(result) {
  if (!readinessValid(result.readiness) || !recommendationValid(result.recommendation,['classic','fast_track_candidate']) ||
      !pendingDecision(result.editorDecision) || !gatesValid(result.gates) || !sha(result.reviewRevision) ||
      result.hub !== null || Object.prototype.hasOwnProperty.call(result,'verdict')) return false;
  const last = result.history.runs[result.history.runs.length-1];
  return last.kind === 'reviewed' && last.reviewRevision === result.reviewRevision && last.readiness.status === result.readiness.status && last.readiness.basis === result.readiness.basis &&
    last.recommendation.status === result.recommendation.status &&
    JSON.stringify(last.recommendation.reasons) === JSON.stringify(result.recommendation.reasons) &&
    (result.recommendation.status !== 'fast_track_candidate' || result.readiness.basis === 'complete' &&
      ['text_only','mixed'].includes(result.readiness.status) && Object.values(result.gates).every(gate => passedGate(gate.status)));
}

function resultValid(result) {
  const v2 = result?.schemaVersion === WIRE_V2;
  if (stopped(result)) return exact(result,['schemaVersion','name','readiness','recommendation','gates','editorDecision','findings','history','hub']) &&
    string(result.name,240) && readinessValid(result.readiness) && result.readiness.status === 'unknown' && result.readiness.basis === 'none' &&
    recommendationValid(result.recommendation,['stopped']) && pendingDecision(result.editorDecision) && gatesValid(result.gates) &&
    Array.isArray(result.findings) && !result.findings.length && result.history === null && result.hub === null;
  if (v2 && (!exact(result,['schemaVersion','name','run','date','version','model','releaseId','inputHash','screens','gaps',
    'hub','comparison','coverage','findings','toFastTrack','counts','readiness','recommendation','gates','editorDecision',
    'reviewRevision','history']) || !string(result.version,35) || !string(result.model,140) ||
    !sha(result.releaseId) || !sha(result.inputHash))) return false;
  if ((!v2 && (result?.schemaVersion !== WIRE || !branded(result.verdict,VERDICTS))) || !positive(result.run) || !string(result.name,240) ||
      !string(result.date,32) || !Array.isArray(result.screens) || !result.screens.length ||
      !result.screens.every(s => s && string(s.id,160) && string(s.name,240))) return false;
  const screens = new Set(result.screens.map(s => s.id));
  return screens.size === result.screens.length && historyValid(result.history,screens) && result.history.run === result.run &&
    (v2 ? result.history.version === 2 && routingValid(result) : result.history.version === 1) &&
    array(result.gaps,result.screens.length+160,gap => string(gap)) && (result.hub === null || string(result.hub,200)) &&
    ['red','yellow','nonText'].every(key => nonnegative(result.counts?.[key])) &&
    array(result.toFastTrack,5,x => x && screens.has(x.screenId) && string(x.issue,1000)) &&
    array(result.coverage,75,x => x && (x.screenId === null || screens.has(x.screenId)) && string(x.requirementId,160) &&
      string(x.text) && string(x.evidence,1000) && branded(x.status,COVERAGE)) &&
    array(result.findings,60,f => f && /^[a-f0-9]{24}$/.test(f.id) && screens.has(f.screenId) && string(f.ruleId,80) &&
      string(f.issue,1000) && string(f.evidence,1000) && (f.variant === null || string(f.variant)) &&
      branded(f.signal,SIGNALS) && branded(f.how,HOW) && typeof f.repeat === 'boolean') &&
    (result.comparison === null || (nonnegative(result.comparison?.newCount) &&
      Object.keys(CHANGES).every(x => nonnegative(result.comparison.counts?.[x])) &&
      array(result.comparison.changes,60,x => x && screens.has(x.screenId) && string(x.issue,1000) && branded(x.status,CHANGES))));
}

function reviewCsv(result) {
  if (!resultValid(result) || stopped(result)) throw Error('Ревью недоступно.');
  const names = new Map(result.screens.map(s => [s.id,s.name]));
  const blanks = ['','',''];
  const rows = [
    ['Раздел','Экран','Статус','Что проверить','Опора','Вариант','Повтор'],
    ...(result.schemaVersion === WIRE_V2 ? [
      ['Готовность текста','',readinessLabel(result.readiness),result.name,...blanks],
      ['Маршрут ревью','',RECOMMENDATIONS[result.recommendation.status],result.name,...blanks],
      ['Решение редактора','',DECISIONS.pending,'',...blanks],
      ...result.recommendation.reasons.map(reason => ['Причина','','',reason.message,...blanks]),
    ] : [['Вердикт','',VERDICTS[result.verdict],result.name,...blanks]]),
    ...result.gaps.map(value => ['Покрытие','','Пробел',value,...blanks]),
    ...result.toFastTrack.map(r => ['До fast-track',names.get(r.screenId),'',r.issue,...blanks]),
    ...result.coverage.map(r => ['Паспорт',names.get(r.screenId) || '',COVERAGE[r.status],r.text,r.evidence,'','']),
    ...result.findings.map(f => [f.ruleId,names.get(f.screenId),[SIGNALS[f.signal],HOW[f.how]].filter(Boolean).join(' · '),f.issue,f.evidence,f.variant || '',f.repeat?'Да':'']),
    ...(result.comparison?.changes || []).map(r => ['С прошлого запуска',names.get(r.screenId),CHANGES[r.status],r.issue,...blanks]),
    ...result.history.runs.map(r => {
      const item=historyEntry(r);
      return ['История','',historyLabel(r),'Запуск '+item.run,item.date,item.model,''];
    }),
    ...(result.hub ? [['Хаб','','',result.hub,...blanks]] : []),
  ];
  return '\ufeff'+rows.map(row => row.map(value => '"'+(/^[\t\r\n]|^\s*[=+\-@]/u.test(value)?"'"+value:value).replace(/"/g,'""')+'"').join(',')).join('\r\n');
}

module.exports = {WIRE,WIRE_V2,WIRE_V3,WIRE_V4,ORIGINAL_NATIVE_TIMEOUT,NS,TYPE,LABELS,REQUIRED,PASSPORT_TEXT_MAX,clarificationFields,clarificationText,VERDICTS,SIGNALS,HOW,CHANGES,COVERAGE,
  RECOMMENDATIONS,DECISIONS,GATE_LABELS,clean,fieldForLabel,historyValid,historyEntry,historyLabel,historyExtends,resultValid,reviewCsv,
  readinessLabel,stopped,passedGate,scopeValid,reviewScope,uxWriterEvidence};
