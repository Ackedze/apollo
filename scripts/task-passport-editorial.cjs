const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {ORIGINALS_REVISION:originalsRevision,originalScripts:originalsPins,PASSPORT_V07_REVISION,passportV07Scripts,
  REVIEWER_CURRENT_REVISION,reviewerCurrentScripts}=require('../src/skills/shared/editorial-profile');

const revision = '1d38b6b1113362206ca19d05015209a47d750136';
const pins = {
  'collect_flow.js': 'ae94d2f657455c2a3badea7e5a014718f3e82df98441114e76b9211cfd7d7fbf',
  'render_passport.js': '3e1d4ed03e678af3f41e5ae853cbd1a6d840b9b15178cc67ed57fe88b29db810',
};

function readPinned(directory, name, sha256) {
  const bytes = fs.readFileSync(path.resolve(directory, name));
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error('Editorial script SHA256 mismatch: '+name);
  }
  return bytes.toString('utf8');
}

function replaceBinding(source, declaration, replacement) {
  const matches = Array.from(source.matchAll(declaration));
  if (matches.length !== 1) throw new Error('Editorial script binding missing or ambiguous: '+declaration.source);
  return source.replace(matches[0][0], () => replacement);
}

function rendererBody(source, dataName) {
  return replaceBinding(source,new RegExp('^const '+dataName+' = \\{\\n[\\s\\S]*?^\\};\\n','gm'),'');
}

function reviewerWrapper(read,revision,exportName,methods,extra='') {
  const reviewCollect=replaceBinding(replaceBinding(replaceBinding(read('collect_review.js'),
    /^const NODE_ID = null;/gm,'const NODE_ID = nodeId;'),
    /^const PASSPORT_ID = null;/gm,'const PASSPORT_ID = passportId;'),
    /^const TEXT_IDS = \[\];/gm,'const TEXT_IDS = textIds;');
  const reviewRender=rendererBody(read('render_review.js'),'REVIEW');
  const start=reviewRender.indexOf('async function pickFont(families, style)');
  if (start < 0) throw new Error('Editorial review renderer entry missing');
  return [
    'exports.'+exportName+' = (() => {',
    reviewRender.slice(0,start),
    'return {revision:'+JSON.stringify(revision)+', reviewCsv, validateReview,',methods,extra,
    'async reviewCollect(figma, passportId, textIds=[], nodeId=null) {',reviewCollect,'},',
    'async reviewRender(figma, REVIEW) {',reviewRender.slice(start),'}',
    '};',
    '})();',
  ].join('\n');
}

function originalsWrapper(directory) {
  const read = name => readPinned(directory,name,originalsPins[name]);
  const passportCollect=read('task-passport/scripts/collect_flow.js');
  const passportRender=rendererBody(read('task-passport/scripts/render_passport.js'),'PASSPORT');
  return reviewerWrapper(name=>read('text-reviewer/scripts/'+name),originalsRevision,'originals',[
    'async passportCollect(figma) {',passportCollect,'},',
    'async passportRender(figma, PASSPORT) {',passportRender,'},',
  ].join('\n'));
}

function taskPassportEditorial(root, useWorkspace = true) {
  const upstream = path.resolve(root,'../../services/apollo-proxy/src/skills/editorial/upstream');
  const workspace = path.join(upstream,'task-passport/scripts');
  const directory = process.env.APOLLO_TASK_PASSPORT_SCRIPTS || (useWorkspace && fs.existsSync(workspace) ? workspace : null);
  const originalsWorkspace = path.join(upstream,'4cb3');
  const originalsDirectory = useWorkspace &&
    (process.env.APOLLO_EDITORIAL_ORIGINALS_ROOT ||
      (Object.keys(originalsPins).every(name=>fs.existsSync(path.join(originalsWorkspace,name))) ? originalsWorkspace : null));
  const passportV07Root=useWorkspace && process.env.APOLLO_TASK_PASSPORT_V07_ROOT;
  const reviewerCurrentRoot=useWorkspace && process.env.APOLLO_TEXT_REVIEWER_CURRENT_ROOT;
  if (originalsDirectory && !directory) throw new Error('Legacy Task Passport scripts are required alongside editorial originals');
  if (passportV07Root && !originalsDirectory) throw new Error('Editorial originals are required alongside Task Passport 0.7');
  if (reviewerCurrentRoot && !originalsDirectory) throw new Error('Legacy editorial originals are required alongside the current Text Reviewer');
  if (!directory) return null;
  const read = name => readPinned(directory,name,pins[name]);
  const collector = read('collect_flow.js');
  const renderer = rendererBody(read('render_passport.js'),'PASSPORT');
  const readV07=name=>readPinned(passportV07Root,name,passportV07Scripts['task-passport/scripts/'+name]);
  const contents = [
    'exports.collect = async function (figma) {', collector, '};',
    'exports.render = async function (figma, PASSPORT) {', renderer, '};',
    originalsDirectory ? originalsWrapper(originalsDirectory) : '',
    passportV07Root ? [
      'exports.passportV07={revision:'+JSON.stringify(PASSPORT_V07_REVISION)+',',
      'async passportCollect(figma, nodeId=null) {',
      replaceBinding(readV07('collect_flow.js'),/^const NODE_ID = null;/gm,'const NODE_ID = nodeId;'),'},',
      'async passportRender(figma, PASSPORT) {',rendererBody(readV07('render_passport.js'),'PASSPORT'),'}};',
    ].join('\n') : '',
    reviewerCurrentRoot ? reviewerWrapper(name=>readPinned(reviewerCurrentRoot,name,reviewerCurrentScripts[name]),
      REVIEWER_CURRENT_REVISION,'reviewerCurrent','','decideAndReconcile,') : '',
  ].join('\n');
  const plugin = {
    name:'task-passport-editorial',
    setup(build) {
      build.onLoad({filter:/[\\/]task-passport[\\/]editorial-scripts\.js$/}, () => ({contents,loader:'js'}));
    },
  };
  const inputs = {revision,sha256:pins};
  if (originalsDirectory) inputs.originals = {revision:originalsRevision,sha256:originalsPins};
  if (passportV07Root) inputs.passportV07 = {revision:PASSPORT_V07_REVISION,sha256:passportV07Scripts};
  if (reviewerCurrentRoot) inputs.reviewerCurrent = {revision:REVIEWER_CURRENT_REVISION,sha256:reviewerCurrentScripts};
  return {plugin,inputs};
}

module.exports = {taskPassportEditorial};
