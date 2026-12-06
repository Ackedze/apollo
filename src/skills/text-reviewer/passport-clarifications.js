const {NS,REQUIRED,LABELS,clarificationText} = require('./protocol');
const BLOCK = 'review-clarifications';
const FIELD = 'review-clarification-field';
const BASE = 'review-clarification-base';
const LABEL = 'review-clarification-label';
const CONFIRMED = 'review-clarification-value';
const acceptedFields = new Set([...REQUIRED,'scenario']);
const tag = (node,key) => node.getSharedPluginData?.(NS,key) || '';
const visible = node => !node.removed && node.visible !== false && node.opacity !== 0;
const writeError = () => { throw Error('TEXT_REVIEWER_PASSPORT_WRITE_FAILED'); };
const fieldRevision = (base,field,hash) => hash([field,base.missing.includes(field),
  base.items.filter(row => row.field === field).map(row => [row.text,row.hypothesis])]);

function read(frame,base,lines,hash) {
  const blocks = frame.children.filter(child => tag(child,'body') === BLOCK);
  const block = blocks.length === 1 ? blocks[0] : null;
  const rows = new Map(), overrides = new Set(), migrated = new Map(), items = [];
  const edits = new Set(lines.filter(({layer})=>layer.getPluginData?.(CONFIRMED) === hash(layer.characters)).map(({field})=>field));
  let conflict = blocks.length > 1;
  if (block?.type === 'FRAME') {
    for (const child of block.children) {
      const label = tag(child,LABEL);
      if (label) {
        const expected = label === 'heading' ? 'Уточнения к ревью' : label === 'scenario' ? 'Ответ на вопросы ревью' : LABELS[label];
        if (child.type !== 'TEXT' || !expected || child.characters !== expected) conflict = true;
        continue;
      }
      const field = tag(child,FIELD), revision = tag(child,BASE);
      if (child.type !== 'TEXT' || !acceptedFields.has(field) || !revision || rows.has(field)) {
        conflict = true;
        continue;
      }
      const value = clarificationText(child.characters);
      rows.set(field,{id:child.id,text:child.characters,revision,visible:visible(child),locked:!!child.locked});
      if (!visible(block) || !visible(child) || !value || edits.has(field) || revision !== fieldRevision(base,field,hash)) continue;
      migrated.set(field,value);
      if (field !== 'scenario') overrides.add(field);
      items.push({id:child.id,field,text:value,hypothesis:false});
    }
  } else if (block) conflict = true;
  const passport = conflict ? base : {
    items:base.items.filter(row => !overrides.has(row.field)).concat(items),
    missing:base.missing.filter(field => !overrides.has(field)),
  };
  return {block,rows,conflict,passport,migrated:conflict ? new Map() : migrated,
    overrides:new Set([...edits,...(conflict ? [] : overrides)])};
}

function answersFrom(values) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw Error('TEXT_REVIEWER_CLARIFICATION_INVALID');
  const answers = Object.entries(values).map(([field,value]) => [field,clarificationText(value)]);
  if (!answers.length || answers.some(([field,value]) => !acceptedFields.has(field) || !value)) {
    throw Error('TEXT_REVIEWER_CLARIFICATION_INVALID');
  }
  return answers;
}

function plan(frame,state,lines,answers) {
  const {block,rows,conflict,migrated} = state;
  if (frame.locked) writeError();
  const changes = [];
  const requested=new Map(answers),resolved=new Set();
  for (const [field,value] of new Map([...migrated,...requested])) {
    const fields = lines.filter(line=>line.field===field);
    const uncertain = fields.filter(({layer,source})=>!layer.characters.trim() ||
      /^(?:Нужно заполнить|Не указано|Гипотеза)/iu.test(layer.characters) ||
      /^(?:Нужно заполнить|Гипотеза)/iu.test(source?.characters || ''));
    const row = fields.length===1 ? fields[0] : uncertain.length===1 ? uncertain[0] : null;
    if (!row || [row.layer,row.source].filter(Boolean).some(node=>{
      for (let parent=node;parent && parent!==frame;parent=parent.parent) if (parent.locked || !visible(parent)) return true;
      return false;
    })) {
      if (requested.has(field)) writeError();
      continue;
    }
    changes.push(Object.assign({value},row));
    resolved.add(field);
  }
  // A legacy block can be removed only when all of its actual answers have a verified destination.
  const remove = !conflict && block?.name === 'Уточнения к ревью' && visible(block) && !block.locked && rows.size &&
    !block.children.some(node=>node.locked) && Array.from(rows).every(([field,row])=>
      resolved.has(field) && row.visible && (requested.has(field) || migrated.has(field)));
  return {changes,legacy:remove ? block : null};
}

function fontsFor(plan,fallback) {
  const fonts=new Map();
  for (const {layer,source} of plan.changes) for (const node of [layer,source].filter(Boolean)) {
    const names=typeof node.fontName==='symbol'
      ? node.getRangeAllFontNames(0,node.characters.length) : [node.fontName || fallback];
    for (const font of names) fonts.set(JSON.stringify([font.family,font.style]),{family:font.family,style:font.style});
  }
  return Array.from(fonts.keys()).sort().map(key=>fonts.get(key));
}

function write(plan,seal,hash) {
  const restore=[];
  try {
    for (const {layer,source,value} of plan.changes) {
      const before=layer.characters, confirmed=layer.getPluginData?.(CONFIRMED) || '';
      restore.push(()=>{layer.characters=before;layer.setPluginData(CONFIRMED,confirmed);});
      layer.characters=value;
      layer.setPluginData(CONFIRMED,hash(value));
      if (source) {
        const text=source.characters;
        restore.push(()=>{source.characters=text;});
        source.characters='Уточнение дизайнера';
      }
    }
    seal?.refresh();
    plan.legacy?.remove();
  } catch (error) {
    for (const undo of restore.reverse()) { try { undo(); } catch {} }
    try { seal?.restore(); } catch {}
    throw error;
  }
}

module.exports = {read,answersFrom,plan,fontsFor,write};
