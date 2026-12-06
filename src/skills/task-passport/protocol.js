const WIRE = 'apollo.task-passport.v1';
const WIRE_V2 = 'apollo.task-passport.v2';
const WIRE_V3 = 'apollo.task-passport.v3';
const WIRE_V4 = 'apollo.task-passport.v4';
const originalWire=wire=>wire===WIRE_V3 || wire===WIRE_V4;
const MAX_BRIEF = 8000;
const ORIGINAL_TEXT_LIMIT = 65536;
const TEXT_REVIEW_FRAME_TYPE = 'apollo-text-review';
const REVIEW_FIELDS = new Map([
  ['Тип задачи', 'task_type'],
  ['Новая фича или доработка', 'task_type'],
  ['Откуда приходит пользователь', 'origin'],
  ['Цель бизнеса', 'goal'],
  ['Целевое действие', 'action'],
  ['Что тексты обязаны донести', 'required_copy'],
  ['Точка входа', 'entry'],
  ['Сценарий по экранам', 'scenario'],
  ['Джоба пользователя', 'job'],
  ['Чувствительные места', 'sensitivity'],
  ['Корнер-кейсы', 'states'],
  ['Как работает фича', 'mechanics'],
  ['Не входит в эту итерацию', 'out_of_scope'],
  ['Подстановки', 'substitutions'],
]);
const SOURCE = { brief:'Из брифа', layout:'Из макета', hypothesis:'Гипотеза — подтвердите', missing:'Нужно заполнить', none:'' };
const BRIEF_FIELDS = [
  {id:'taskType', label:'Тип задачи', hint:'Это новая фича, доработка или редизайн?', primary:true},
  {id:'goal', label:'Цель бизнеса', hint:'Какую задачу бизнеса решает флоу?', primary:true},
  {id:'origin', label:'Точка входа', wireLabel:'Откуда приходит пользователь', hint:'Откуда пользователь приходит и что видит до флоу?', primary:true},
  {id:'risks', label:'Риски и ограничения', hint:'Что пользователь может потерять или в чём его ограничивают?'},
  {id:'conditions', label:'Условия и исключения', hint:'Какие условия и исключения нужно учесть?'},
];
const EMPTY_BRIEF = Object.freeze(Object.fromEntries(BRIEF_FIELDS.map(({id}) => [id,''])));
const PLACEHOLDER = 'Доработка: …\nЦель бизнеса: …\nПользователь приходит из…\nМожет потерять… / Ограничения…\nУсловия и исключения…';
const EDITORIAL_FIELDS = {
  task_type:'Тип задачи', origin:'Откуда приходит пользователь', goal:'Цель бизнеса',
  action:'Целевое действие', required_copy:'Что тексты обязаны донести',
};
const LINK_SIGNALS = {
  connector:'Стрелка', prototype:'Прототип', numbering:'Нумерация', stepper:'Степпер',
  button:'Кнопка', screen_type:'Тип экрана', geometry:'Расположение',
};
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max && !value.includes('\0');
const originalText = value => typeof value === 'string' && value.length <= ORIGINAL_TEXT_LIMIT &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
const originalNonempty = value => originalText(value) && value.trim().length>0;
const list = (value, max, test) => Array.isArray(value) && value.length > 0 && value.length <= max && value.every(test);
const hasOwn = (value,key) => Object.prototype.hasOwnProperty.call(value,key);
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => hasOwn(value,key));
const clean = value => value.replace(/\s+/gu,' ').trim();
const templateLine = value => clean(value).toLowerCase().replace(/[\s:.…]+$/gu,'');
const templateLines = new Set(PLACEHOLDER.split('\n').map(templateLine));

function reviewFieldForLabel(label) {
  return typeof label === 'string' ? REVIEW_FIELDS.get(label.trim()) : undefined;
}

const briefLengthError = max => max===MAX_BRIEF ? 'Сократите бриф до 8 000 символов.' : 'Сократите бриф до 65 536 символов.';

function briefError(brief, {field = false,max = MAX_BRIEF} = {}) {
  if (typeof brief !== 'string' || brief.includes('\0')) return 'Уберите из брифа недопустимые символы.';
  if (brief.length > max) return briefLengthError(max);
  if (!brief.trim()) return 'Добавьте короткий бриф. Напишите, что меняется, зачем или откуда пользователь приходит.';
  if (clean(brief) === clean(PLACEHOLDER)) return 'Заполните хотя бы один пункт своими словами.';
  const content = field ? brief : brief.split(/\r?\n/u).filter(line => !templateLines.has(templateLine(line))).join(' ');
  const rest = clean(content).toLowerCase();
  if (!rest) return 'Заполните хотя бы один пункт своими словами.';
  const words = rest.split(' ');
  if (!/\p{L}/u.test(rest) || /^(?:нет|тест|test|asdf|qwerty)[.!…]*$/u.test(rest) ||
      /^(\p{L})\1{3,}$/u.test(rest) || words.length >= 3 && words.every(word => word === words[0])) {
    return 'Опишите, что меняется, зачем или откуда начинается флоу.';
  }
  return '';
}

function briefWords(value) {
  return value.split(/\r?\n/u).filter(line=>!templateLines.has(templateLine(line))).join(' ').toLowerCase()
    .match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:[-’'][\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu) || [];
}

function supportedBriefLanguage(words) {
  return words.filter(word=>{
    const letters=word.match(/\p{L}/gu);
    return letters?.every(letter=>/[\p{Script=Cyrillic}\p{Script=Latin}]/u.test(letter));
  }).length * 10 >= words.length * 7;
}

function freeBriefError(brief) {
  if (!brief) return 'Кратко опишите, что меняется, для кого и в каком продукте.';
  if (!originalText(brief)) return brief.length>ORIGINAL_TEXT_LIMIT ? briefLengthError(ORIGINAL_TEXT_LIMIT) :
    'Уберите из брифа недопустимые символы.';
  const error=briefError(brief,{max:ORIGINAL_TEXT_LIMIT});
  if (error) return error;
  const words=briefWords(brief);
  if (!words.length || words.length>1 && words.every(word=>word===words[0])) return 'Опишите задачу своими словами.';
  return supportedBriefLanguage(words) ? '' : 'Напишите не менее 70% слов кириллицей или латиницей.';
}

function briefInput(fields,max=MAX_BRIEF) {
  const entered = BRIEF_FIELDS.filter(({id}) => fields[id].trim());
  const brief = entered.map(({id,label,wireLabel}) => (wireLabel || label)+': '+fields[id].trim()).join('\n');
  const values = entered.map(({id}) => fields[id]);
  const primary = BRIEF_FIELDS.filter(field => field.primary);
  const reject = (error, targets = entered.length ? entered : primary) => ({
    error, invalidBriefFields:targets.map(({id}) => id),
  });
  if (brief.length > max) return reject(briefLengthError(max));
  if (values.some(value => value.includes('\0'))) return reject('Уберите из брифа недопустимые символы.');
  const text = values.filter(value => clean(value) !== clean(PLACEHOLDER)).join('\n');
  const error = briefError(text,{max});
  if (error) return reject(entered.length && !text.trim() ? 'Заполните хотя бы один пункт своими словами.' : error);
  if (!primary.some(({id}) => !briefError(fields[id],{max}))) {
    return reject('Опишите тип задачи, цель бизнеса или точку входа.',primary);
  }
  // Only word fragments typed by the designer count. The wire labels and unfilled template lines do not.
  const words = briefWords(text);
  if (words.length >= 3 && words.every(word => word === words[0])) {
    return reject('Опишите, что меняется, зачем или откуда начинается флоу.');
  }
  if (words.length < 15) return reject('Добавьте деталей. В брифе должно быть не меньше 15 слов.');
  if (!supportedBriefLanguage(words)) {
    return reject('Напишите не менее 70% слов кириллицей или латиницей.');
  }
  return {brief};
}

function editorialContextValid(context, snapshot, sections, brief) {
  const fields = Object.keys(EDITORIAL_FIELDS);
  if (!exact(context,['readiness','fields','links']) || !['sufficient','insufficient'].includes(context.readiness) ||
      !exact(context.fields,fields) || !fields.every(key => ['grounded','vague','missing'].includes(context.fields[key])) ||
      context.readiness === 'sufficient' && !fields.every(key => context.fields[key] === 'grounded') ||
      !Array.isArray(snapshot?.screens) || !snapshot.screens.length || !Array.isArray(snapshot.links) ||
      !Array.isArray(context.links) || context.links.length > 240) return false;
  if (!snapshot.screens.every((screen,index) => screen?.id === 's'+(index+1) && typeof screen.name === 'string' &&
      [screen.texts,screen.buttons,screen.components].every(values => Array.isArray(values) && values.every(value => typeof value === 'string')))) return false;
  const ids = new Set(snapshot.screens.map(screen => screen.id));
  const links = new Set();
  for (const link of context.links) {
    if (!exact(link,['from','to','signal','confidence','confirmation']) || !ids.has(link.from) || !ids.has(link.to) ||
        link.from === link.to || !hasOwn(LINK_SIGNALS,link.signal) || !['high','medium','low'].includes(link.confidence) ||
        !['observed','unconfirmed'].includes(link.confirmation)) return false;
    const id = [link.from,link.to,link.signal].join(':');
    if (links.has(id) || link.confirmation === 'observed' &&
        (!['connector','prototype'].includes(link.signal) || !snapshot.links.some(row =>
          row?.from === link.from && row.to === link.to && row.signal === link.signal))) return false;
    links.add(id);
  }
  if (!sections) return true;
  const rows = sections.flatMap(section => section.rows);
  return fields.filter(key => context.fields[key] === 'grounded').every(key => rows.some(row =>
    row.label === EDITORIAL_FIELDS[key] && row.items.some(item => {
      if (!item.quote) return false;
      const quote = clean(item.quote);
      if (item.source === 'brief') return item.screen === null && (brief === undefined || clean(brief).includes(quote));
      if (item.source !== 'layout' || !['action','required_copy'].includes(key) || clean(item.value) !== quote) return false;
      return snapshot.screens.some(screen => screen.name === item.screen &&
        [screen.name,...screen.texts,...screen.buttons,...screen.components].some(value => {
          const captured = clean(value);
          // Proxy allows a literal excerpt for an action. Required copy uses the full captured text.
          return key === 'action' ? captured.includes(quote) : captured === quote;
        }));
    })));
}

function resultValid(value, version = WIRE, snapshot, brief) {
  if (version !== WIRE && version !== WIRE_V2) return false;
  if (value?.status === 'brief_insufficient') return (version === WIRE || exact(value,['status','questions'])) &&
    list(value.questions, 32, question => text(question,500));
  const draft = value?.status === 'draft' && list(value.sections, 7, section =>
    text(section?.title, 80) && list(section.rows, 5, row =>
      text(row?.label, 100) && list(row.items, 180, item =>
        text(item?.value, 1200) && typeof item.source === 'string' && hasOwn(SOURCE,item.source) &&
        (item.screen === null || text(item.screen,240)) && (item.quote === null || text(item.quote,400)))));
  return draft && (version === WIRE || exact(value,['status','sections','editorialContext']) &&
    editorialContextValid(value.editorialContext,snapshot,value.sections,brief));
}

function originalPassportValid(passport, flowIds,wire=WIRE_V3) {
  return exact(passport,['flowIds','title','subtitle','status','sections']) &&
    Array.isArray(passport.flowIds) && passport.flowIds.length===flowIds.length &&
    flowIds.every((id,index)=>passport.flowIds[index]===id) &&
    ['title','subtitle','status'].every(key=>originalNonempty(passport[key])) &&
    Array.isArray(passport.sections) && (wire===WIRE_V4 || passport.sections.length>0) && passport.sections.every(section=>
      exact(section,['name','rows']) && originalNonempty(section.name) && Array.isArray(section.rows) && section.rows.every(row=>
        exact(row,['label','source','value']) &&
        (section.name==='Вопросы дизайнеру' ? originalText(row.label) : originalNonempty(row.label)) &&
        hasOwn(SOURCE,row.source) && originalNonempty(row.value)));
}

function originalPassportView(output, flow, wire=WIRE_V3) {
  if (!Array.isArray(output?.questions) || !output.questions.every(originalNonempty)) return null;
  if (output.status===(wire===WIRE_V4 ? 'clarification_required' : 'brief_insufficient') || output.status==='flow_not_found') {
    if (output.status==='clarification_required' &&
      (output.questions.length!==1 || !Array.isArray(output.links) || output.links.length)) return null;
    return output.passport===null && output.csv===null ? {status:output.status,questions:output.questions} : null;
  }
  if (output.status!=='draft' || !originalPassportValid(output.passport,flow.flowIds,wire) ||
      typeof output.csv!=='string' || !/^\uFEFF?"Раздел","Информация"(?:\r?\n|$)/u.test(output.csv) ||
      wire!==WIRE_V4 && !output.csv.includes('\n') || !Array.isArray(output.links)) return null;
  const ids=new Set(flow.screens.map(screen=>screen.id)), indexes=new Set();
  for (const link of output.links) {
    if (!exact(link,['edgeIndex','from','to','source','status','confidence','reason','question']) ||
        !['confirmed','hypothesis','unknown'].includes(link.status) ||
        !['high','medium','low','unknown'].includes(link.confidence) || !text(link.source,120) || !originalText(link.reason) ||
        (link.question!==null && !originalNonempty(link.question)) ||
        [link.from,link.to].some(value=>value!==null && !text(value,160))) return null;
    if (link.edgeIndex!==null) {
      if (!Number.isSafeInteger(link.edgeIndex) || indexes.has(link.edgeIndex)) return null;
      const edge=flow.edges[link.edgeIndex];
      if (!edge || [edge.from,edge.to,edge.source].some((value,index)=>value!==[link.from,link.to,link.source][index])) return null;
      indexes.add(link.edgeIndex);
    }
    if (link.status==='confirmed' && (link.edgeIndex===null || link.source!=='prototype' ||
        !ids.has(link.from) || !ids.has(link.to) || flow.edges[link.edgeIndex].status!=='confirmed')) return null;
  }
  if (wire!==WIRE_V4 && indexes.size!==flow.edges.length) return null;
  const sections=output.passport.sections.filter(section=>wire!==WIRE_V4 || section.rows.length).map(section=>({title:section.name,rows:section.rows.map(row=>({
    label:row.label,items:[{source:row.source,value:row.value,screen:null,quote:null}],
  }))}));
  const {title,subtitle,status}=output.passport;
  return {status:'draft',sections,questions:output.questions,...(wire===WIRE_V4 ? {cover:{title,subtitle,status}} : {})};
}

function itemSource(item) {
  return [item.source === 'missing' ? '' : SOURCE[item.source], item.screen].filter(Boolean).join(' · ');
}

function passportCsv(result, skillVersion) {
  if (!resultValid(result) || result.status !== 'draft') throw Error('Паспорт недоступен.');
  const field = value => {
    // Keep copied briefs and layer names literal when a spreadsheet opens the CSV.
    const safe = /^\s*[=+\-@]/.test(value) || /^[\t\r\n]/.test(value) ? "'" + value : value;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  if (skillVersion === '0.5.0' || skillVersion === '0.6.0') {
    const source = item => (itemSource(item) || SOURCE[item.source]).replace(/^./u,letter => letter.toLowerCase());
    const rows = result.sections.flatMap(({title,rows}) => rows.flatMap(({label,items}) => {
      if (title === 'Вопросы дизайнеру') return items.map(item => [title,item.value]);
      if (items.length === 1) {
        const [item] = items, origin = source(item);
        return [[title,label + (origin ? ' [' + origin + ']' : '') + ': ' + item.value]];
      }
      return [[title,label + ':\n' + items.map(item => {
        const origin = source(item);
        return '– ' + item.value + (origin ? ' (' + origin + ')' : '');
      }).join('\n')]];
    }));
    return '\ufeff' + [['Раздел','Информация'], ...rows].map(row => row.map(field).join(',')).join('\r\n');
  }
  return '\ufeff' + [['Раздел','Пункт','Значение','Источник','Цитата'], ...result.sections.flatMap(section =>
    section.rows.flatMap(row => row.items.map(item => [
      section.title, row.label, item.value, itemSource(item) || SOURCE[item.source], item.quote || '',
    ])))].map(line => line.map(field).join(',')).join('\r\n');
}

module.exports = {
  WIRE, WIRE_V2, WIRE_V3, WIRE_V4, originalWire, MAX_BRIEF, ORIGINAL_TEXT_LIMIT, originalText, BRIEF_FIELDS, EMPTY_BRIEF, PLACEHOLDER, EDITORIAL_FIELDS, LINK_SIGNALS, TEXT_REVIEW_FRAME_TYPE,
  briefError, briefInput, freeBriefError, editorialContextValid, resultValid, originalPassportValid, originalPassportView,
  itemSource, passportCsv, reviewFieldForLabel,
};
