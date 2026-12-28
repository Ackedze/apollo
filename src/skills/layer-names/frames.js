const p = require('./protocol');

const clean = s => s.trim().replace(/\s+/gu,' ');
const normalized = s => clean(s.normalize('NFKC').toLowerCase().replace(/ё/gu,'е'));
const key = s => clean(normalized(s).replace(/[^\p{L}\p{N}]+/gu,' '));
const generic = /^(?:(?:copy of|копия) )?(?:frame|group|desktop|screen|page|фрейм|экран|группа|страница|без названия|untitled|artboard|слой|layer)(?: \d+)*$/u;
const device = /^(?:iphone|android|ipad|macbook|pixel|tablet|mobile|web)(?: (?:pro|max|plus|mini|large|small|air|\d+))*$/u;
const technical = value => !value || generic.test(value) || device.test(value);
const numbered = i => String(i+1).padStart(2,'0');
function withEmoji(oldName, name) {
  const emoji = oldName.match(/\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*|\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3/gu) || [];
  return [...emoji.filter(e=>!name.includes(e)),name].join(' ');
}

function localFrames(snapshot, details) {
  if (!p.snapshotValid(snapshot) || !Array.isArray(details) || details.length !== snapshot.nodes.length
    || !snapshot.nodes.every(n=>n.type==='FRAME')) throw Error('Не удалось прочитать фреймы.');
  const counts = new Map(), used = new Set();
  for (const node of snapshot.nodes) {
    const k = normalized(node.oldName);
    counts.set(k,(counts.get(k)||0)+1);
    used.add(key(k));
  }
  const frames = snapshot.nodes.map(({nodeId,oldName},i)=>{
    const k = key(oldName), {width,height,heading,actions} = details[i];
    const issue = !clean(oldName) ? 'Без названия' : technical(k) ? 'Стандартное имя' : counts.get(normalized(oldName))>1 ? 'Имя повторяется' : '';
    const title = !technical(key(heading)) && !/^SLOT(?:\b|[/:])/iu.test(heading) ? heading : '';
    const name = title || (!technical(k) ? clean(oldName) : 'Экран '+numbered(i));
    return {nodeId,oldName,issue,title,name,width,height,actions};
  });
  const changes = [];
  for (const [i,f] of frames.entries()) {
    if (!f.issue) continue;
    const base = withEmoji(f.oldName,f.name).slice(0,120).trimEnd();
    let newName = base;
    for (let n=1; used.has(key(newName)); n++) {
      const suffix = ' · '+numbered(i)+(n===1?'':' ('+n+')');
      newName = base.slice(0,120-suffix.length).trimEnd()+suffix;
    }
    used.add(key(newName));
    changes.push({nodeId:f.nodeId,oldName:f.oldName,newName,category:f.title?'recommended':'optional',
      reason:f.issue+(f.title ? '. По заголовку экрана' : '. Заголовок не найден, проверь вариант')});
  }
  return {frames,plan:{changes}};
}

function frameProblem(snapshot,changes) {
  if (changes.some(c=>!c.newName.trim() || c.oldName===c.newName)) return 'Введи новое название или сними отметку.';
  if (!p.planValid({changes},snapshot)) return 'Проверь новые имена. Сохрани эмодзи, убери пробелы по краям и не используй имя SLOT.';
  const chosen = new Set(changes.map(c=>c.nodeId));
  const used = new Set(snapshot.nodes.filter(n=>!chosen.has(n.nodeId)).map(n=>key(n.oldName)));
  for (const c of changes) {
    const k = key(c.newName);
    if (!k || c.newName.length>120) return 'Введи название с буквами или цифрами до 120 символов.';
    if (used.has(k)) return 'Имя «'+c.newName+'» уже занято. Измени его или сними отметку.';
    used.add(k);
  }
  return '';
}

// Both Front Review formats use temporary ids. The mapping to Figma stays local.
function frameDraft(frames, all) {
  const issueCount=frames.filter(f=>f.issue).length;
  if (!issueCount) all=true;
  const targets = frames.filter(f=>all || f.issue);
  const screens = targets.map((f,i)=>{
    const label = key(f.name+' '+f.oldName);
    const kind = /ошиб|не удалось|отказано|error/u.test(label) ? 'error'
      : /успеш|выполнен|отправлен|оплачен|success/u.test(label) ? 'success'
      : /загрузк|loading/u.test(label) ? 'loading' : /нет данных|ничего не найдено|empty/u.test(label) ? 'empty'
      : /диалог|модал|dialog|modal/u.test(label) ? 'dialog' : 'unknown';
    return {id:'s'+(i+1),name:f.name,kind,width:f.width,height:f.height,actions:f.actions};
  });
  const contextNames = all ? [] : frames.filter(f=>!f.issue).map(f=>clean(f.oldName));
  const data = all ? {screens} : {screens,contextNames};
  const labels = contextNames.concat(screens.flatMap(s=>[s.name,...s.actions]));
  const invalid = labels.find(s=>!safeLabel(s))
    ?? contextNames.find(s=>/(?:^|[^\p{L}\d])(?:s\d+|id|ид)(?![\p{L}\d])/iu.test(s));
  const problem = invalid!==undefined ? 'Проверь подпись «'+invalid+'». Убери ссылки, длинные номера и личные данные. Лимит — 120 символов.'
    : screens.some(s=>![s.width,s.height].every(n=>Number.isFinite(n)&&n>0&&n<=100000)) ? 'Проверь размеры фреймов.' : '';
  return {data,targets,problem,all,issueCount};
}

const identifier = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}@]|\/\/|(?:https?|file|figma|mailto|data|javascript):|[\p{L}\d-]+\.[\p{L}]{2,}|\bI?\d+:\d+\b|(?:\d[\s().+\-]*){5}/iu;
const fullName = /(?:^|\s)[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+(?:ов[а]?|ев[а]?|ин[а]?|ич|на|ский|ская|ко)(?!\p{L})/u;
function safeLabel(s) {
  return p.name(s) && s.length<=120 && !identifier.test(s.normalize('NFKC')) && !fullName.test(s.normalize('NFKC'));
}

function agentPlan(body,reply,targets) {
  const fields = ['version','provider','model','requestId','revision'];
  const invalid = ()=>{throw Error('Агент не вернул уникальные имена для всех запрошенных фреймов. Локальные варианты сохранены.');};
  if (!p.exact(reply,fields.concat('result')) || fields.some(k=>body[k]!==reply[k]) || !p.exact(reply.result,['names'])
    || !Array.isArray(reply.result.names) || reply.result.names.length!==targets.length) invalid();
  const used = new Set((body.contextNames || []).map(key)), byId = new Map();
  for (const row of reply.result.names) {
    if (!p.exact(row,['screenId','name']) || byId.has(row.screenId) || !safeLabel(row.name)
      || !/[а-яё]{2}/iu.test(row.name) || technical(key(row.name)) || used.has(key(row.name))) invalid();
    byId.set(row.screenId,row.name);
    used.add(key(row.name));
  }
  const changes = [];
  targets.forEach(({nodeId,oldName,issue},i)=>{
    const name = byId.get(body.screens[i].id);
    if (!name) invalid();
    const newName = withEmoji(oldName,name);
    if (newName!==oldName) changes.push({nodeId,oldName,newName,category:issue?'recommended':'optional',reason:'Предложение агента'});
  });
  return {changes};
}

async function frameRequest(request,signal,body) {
  const url = 'http://localhost:3001/v1/front-review/screen-names';
  const json=body && JSON.stringify(body);
  if (json && new TextEncoder().encode(json).byteLength>(body.version===2 ? 24*1024*1024 : 128*1024))
    throw Error('Запрос слишком большой. Выдели меньше фреймов и повтори проверку.');
  const response = await request(body ? url : url+'?context=1',body
    ? {method:'POST',headers:{'Content-Type':'application/json','X-Front-Review':'1'},body:json,signal}
    : {method:'GET',signal});
  if (response.status===404) throw Error('Обнови Apollo Proxy для умных названий.');
  const value = await response.json();
  if (value?.code==='BUSY' || value?.reason==='BUSY') throw Error('Агент занят. Попробуй позже.');
  if (value?.code==='PROVIDER_CHANGED') throw Error('Агент изменился. Проверь получателя заново.');
  if (!response.ok) throw Error('Не удалось получить названия. Проверь данные и подключение к Apollo Proxy.');
  if (!body && (value?.version!==2 || value.contextNames!==true || value.large!==true || value.available!==true
    || !['codex','claude','alfagen'].includes(value.provider) || !(value.model===null || p.string(value.model,256))))
    throw Error('Умные названия недоступны. Проверь выбранного агента и версию Apollo Proxy.');
  return value;
}
module.exports = {localFrames,frameProblem,frameDraft,agentPlan,frameRequest};
