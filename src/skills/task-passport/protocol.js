const WIRE = 'apollo.task-passport.v1';
const WIRE_V2 = 'apollo.task-passport.v2';
const MAX_BRIEF = 8000;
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
const BRIEF_HINTS = [
  'Это новая фича, доработка или редизайн?',
  'Какую задачу бизнеса решает флоу?',
  'Откуда пользователь приходит и что видит до флоу?',
  'Что пользователь может потерять или в чём его ограничивают?',
  'Какие условия и исключения нужно учесть?',
];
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

function briefError(brief) {
  if (typeof brief !== 'string' || brief.includes('\0')) return 'Уберите из брифа недопустимые символы.';
  if (brief.length > MAX_BRIEF) return 'Сократите бриф до 8 000 символов.';
  if (!brief.trim()) return 'Добавьте короткий бриф. Напишите, что меняется, зачем или откуда пользователь приходит.';
  const rest = clean(brief.split(/\r?\n/u).filter(line => !templateLines.has(templateLine(line))).join(' ')).toLowerCase();
  if (!rest) return 'Заполните хотя бы один пункт своими словами.';
  const words = rest.split(' ');
  if (!/\p{L}/u.test(rest) || /^(?:нет|тест|test|asdf|qwerty)[.!…]*$/u.test(rest) ||
      /^(\p{L})\1{3,}$/u.test(rest) || words.length >= 3 && words.every(word => word === words[0])) {
    return 'Опишите, что меняется, зачем или откуда начинается флоу.';
  }
  return '';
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
        [screen.name,...screen.texts,...screen.buttons,...screen.components].some(value => clean(value) === quote));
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

function itemSource(item) {
  return [item.source === 'missing' ? '' : SOURCE[item.source], item.screen].filter(Boolean).join(' · ');
}

function passportCsv(result) {
  if (!resultValid(result) || result.status !== 'draft') throw Error('Паспорт недоступен.');
  const field = value => {
    // Keep copied briefs and layer names literal when a spreadsheet opens the CSV.
    const safe = /^\s*[=+\-@]/.test(value) || /^[\t\r\n]/.test(value) ? "'" + value : value;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  return '\ufeff' + [['Раздел','Пункт','Значение','Источник','Цитата'], ...result.sections.flatMap(section =>
    section.rows.flatMap(row => row.items.map(item => [
      section.title, row.label, item.value, itemSource(item) || SOURCE[item.source], item.quote || '',
    ])))].map(line => line.map(field).join(',')).join('\r\n');
}

module.exports = {
  WIRE, WIRE_V2, MAX_BRIEF, BRIEF_HINTS, PLACEHOLDER, EDITORIAL_FIELDS, LINK_SIGNALS, TEXT_REVIEW_FRAME_TYPE,
  briefError, editorialContextValid, resultValid, itemSource, passportCsv, reviewFieldForLabel,
};
