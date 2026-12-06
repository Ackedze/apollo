const { minimalRoots } = require('../../document-audit/scoped-recheck');
const {parallel}=require('../../document-audit/reads');
const editorialScripts = require('./editorial-scripts');
const {collectPassport,collectOriginalPassport,originalImages,renderPassport,visibleOnPage} = require('./editorial-native');
const {PASSPORT_V07_REVISION}=require('../shared/editorial-profile');
const { currentPageTarget } = require('../../canvas-target');
const {
  resultValid, originalPassportValid, editorialContextValid, EDITORIAL_FIELDS, itemSource, WIRE, WIRE_V2, WIRE_V3, WIRE_V4, originalWire,
  TEXT_REVIEW_FRAME_TYPE, reviewFieldForLabel,
} = require('./protocol');

const NS = 'neuroredakciya';
const TYPE = 'task-passport';
const BODY = 'apollo-body-v1';
const EDITORIAL_BODY = 'apollo-editorial-body-v1';
const EDITORIAL_DATA = 'task-passport-editorial-v2';
const WIDTH = 760;
const FRAMES = new Set(['FRAME','COMPONENT','INSTANCE']);
const CONTAINERS = new Set(['SECTION','GROUP']);
const color = (r,g,b) => [{type:'SOLID',color:{r,g,b}}];
const clean = value => typeof value === 'string' ? value.replace(/\s+/g,' ').trim() : '';
const visible = node => !node.removed && node.visible !== false && node.opacity !== 0;
function visibleRoot(node) {
  for (let current = node; current && current.type !== 'PAGE'; current = current.parent) {
    if (!visible(current)) return false;
  }
  return true;
}
const fail = code => { throw Error(code); };
const box = node => node.absoluteBoundingBox;

function bounds(nodes) {
  const boxes = nodes.map(box);
  if (boxes.some(b => !b || ![b.x,b.y,b.width,b.height].every(Number.isFinite) || b.width <= 0 || b.height <= 0)) fail('TASK_PASSPORT_AREA_INVALID');
  return boxes;
}

function selectedRoots(page, selection) {
  const roots = minimalRoots(Array.from(selection))
    .filter(node => currentPageTarget(node,page.id) && visibleRoot(node))
    .sort((a,b) => a.id.localeCompare(b.id));
  if (!roots.length || roots.some(n => !FRAMES.has(n.type) && !CONTAINERS.has(n.type))) fail('TASK_PASSPORT_SELECTION_REQUIRED');
  return roots;
}

async function resolvePassportScope(api,page,selection,link,guard) {
  const roots=minimalRoots(Array.from(selection)).filter(node=>visibleOnPage(node,page) &&
    (FRAMES.has(node.type) || CONTAINERS.has(node.type)) && node.getSharedPluginData?.(NS,'type')!==TYPE);
  if (roots.length) return {page,roots:roots.sort((a,b)=>a.id.localeCompare(b.id)),source:'selection'};
  if (link) {
    if (!api.fileKey) return {issue:'TASK_PASSPORT_LINK_FILE_UNVERIFIED'};
    if (link.fileKey!==api.fileKey) return {issue:'TASK_PASSPORT_LINK_OTHER_FILE'};
    let node;
    try { node=await api.getNodeByIdAsync(link.nodeId); }
    catch { guard();return {issue:'TASK_PASSPORT_LINK_UNAVAILABLE'}; }
    guard();
    let targetPage=node;
    while (targetPage && targetPage.type!=='PAGE') targetPage=targetPage.parent;
    if (!targetPage || targetPage.removed || node?.id!==link.nodeId ||
        node!==targetPage && (!visibleOnPage(node,targetPage) || !FRAMES.has(node.type) && !CONTAINERS.has(node.type)))
      return {issue:'TASK_PASSPORT_LINK_UNAVAILABLE'};
    try { await targetPage.loadAsync?.(); }
    catch { guard();return {issue:'TASK_PASSPORT_LINK_UNAVAILABLE'}; }
    guard();
    return {page:targetPage,roots:[node],source:'link'};
  }
  const sections=[];
  const pages=Array.from(api.root?.children || [page]);
  try {
    await parallel(pages,2,async targetPage=>{
      guard();
      await targetPage.loadAsync?.();
      guard();
      for (const node of targetPage.findAll(node=>node.type==='SECTION' && /^на проверку$/iu.test(node.name.trim()))) {
        if (visibleOnPage(node,targetPage)) sections.push({page:targetPage,roots:[node],source:'section-name'});
      }
    });
  } catch { guard();return {issue:'TASK_PASSPORT_SCOPE_UNREADABLE'}; }
  if (sections.length===1) return sections[0];
  if (!sections.length) return {issue:'TASK_PASSPORT_FLOW_NOT_FOUND'};
  return {issue:'TASK_PASSPORT_SCOPE_AMBIGUOUS',pages:Array.from(new Set(sections.map(item=>item.page.name))).sort()};
}

async function captureEditorialPassport(api, scripts = editorialScripts, selection) {
  if (!scripts) return null;
  const page = api.currentPage;
  const rootsOf = nodes => selectedRoots(page,nodes).filter(node => node.getSharedPluginData?.(NS,'type') !== TYPE);
  const roots = rootsOf(selection || page.selection);
  if (!roots.length) fail('TASK_PASSPORT_SELECTION_REQUIRED');
  const capture = await collectPassport(api,roots,scripts.collect);
  if (!selection && rootsOf(page.selection).map(node => node.id).sort().join(',') !== capture.key) fail('TASK_PASSPORT_STALE');
  return capture;
}

function captureFlow(api, {selection = api.currentPage.selection, review = false, rawReview = false} = {}) {
  const page = api.currentPage;
  const roots = selectedRoots(page,selection);
  const frames = [], notes = [], connectors = new Map(), screenByNode = new Map();
  let seen = 0;
  function visit(node) {
    if (++seen > 12000) fail('TASK_PASSPORT_CAPTURE_LIMIT');
    const type = node.getSharedPluginData?.(NS,'type');
    return visible(node) && type !== TYPE && (!review || ![TEXT_REVIEW_FRAME_TYPE,'text-review-summary','text-review-screen','text-review'].includes(type));
  }
  function findScreens(node, expandFrame) {
    if (!visit(node)) return;
    const children = node.children || [];
    if (FRAMES.has(node.type)) {
      const nested = node.type === 'FRAME' && expandFrame && children.filter(c => {
        const b = box(c);
        return FRAMES.has(c.type) && visible(c) && b?.width >= 300 && b?.height >= 300;
      }).length >= 2;
      if (!nested) { frames.push(node); return; }
    }
    if (node.type === 'CONNECTOR') connectors.set(node.id,node);
    if (node.type === 'TEXT' && clean(node.characters)) notes.push(clean(node.characters).slice(0,400));
    if (FRAMES.has(node.type) || CONTAINERS.has(node.type)) {
      for (const child of children) findScreens(child,true);
    }
  }
  for (const root of roots) findScreens(root,roots.length === 1);
  if (!frames.length) fail('TASK_PASSPORT_SELECTION_REQUIRED');
  if (notes.length > 40) fail('TASK_PASSPORT_CAPTURE_LIMIT');
  const ordered = bounds(frames).map((b,i) => ({node:frames[i], b}))
    .sort((a,b) => a.b.x+a.b.y-b.b.x-b.b.y || a.node.id.localeCompare(b.node.id));
  const screens = [], reactions = [], reviewTexts = new Map(), rawReviewTexts = rawReview ? new Map() : null;

  for (const [index, {node,b}] of ordered.entries()) {
    const id = 's'+(index+1), texts = [], buttons = new Map(), components = new Set(), raw = rawReview ? [] : null;
    function scan(layer, button) {
      if (!visit(layer)) return;
      screenByNode.set(layer.id,id);
      if (layer.type === 'INSTANCE' && /^(?:\[[DM]\]|Corporate)|Header|SideMenu|NavigationBar|HomeIndicator|\b\w+View\b/i.test(layer.name)) {
        components.add(clean(layer.name).slice(0,120));
      }
      if (layer !== node && FRAMES.has(layer.type) && /button|btn|кнопк|cta/i.test(layer.name)) button = layer.id;
      if (layer.type === 'TEXT') {
        const characters = layer.characters;
        const value = clean(characters);
        if (value) {
          if (raw) raw.push([layer.id,characters]);
          const bounds = box(layer);
          const text = {value,x:bounds?.x ?? b.x,y:bounds?.y ?? b.y};
          if (review) {
            const name = clean(layer.name).toLowerCase();
            text.layer = {id:layer.id,text:value,role:button ? 'button' : /^(title|description|label|placeholder|error)$/.test(name) ? name : ''};
          }
          texts.push(text);
          if (button && !buttons.has(button)) buttons.set(button,value.slice(0,400));
        }
      }
      if (layer.type === 'CONNECTOR') connectors.set(layer.id,layer);
      for (const reaction of layer.reactions || []) {
        for (const action of reaction.actions || [reaction.action]) {
          if (action?.type === 'NODE' && action.destinationId) reactions.push([id,action.destinationId]);
        }
      }
      for (const child of layer.children || []) scan(child,button);
    }
    scan(node,null);
    if (raw) rawReviewTexts.set(node.id,raw);
    const orderedTexts = texts.sort((a,b) => a.y-b.y || a.x-b.x)
      .flatMap(({value}) => (value.match(/.{1,200}/gu) || []).map(part => part.trim()).filter(Boolean));
    if (review) reviewTexts.set(node.id,texts.map(t => t.layer));
    if (orderedTexts.length > 160 || buttons.size > 40 || components.size > 40) fail('TASK_PASSPORT_CAPTURE_LIMIT');
    screens.push({id,name:clean(node.name).slice(0,240) || 'Экран '+(index+1),
      box:[b.x,b.y,b.width,b.height].map(Math.round), texts:orderedTexts,
      buttons:Array.from(new Set(buttons.values())),components:Array.from(components)});
  }
  // Top-level arrows can be outside a selected section. Only their endpoints are used.
  for (const layer of page.children) if (layer.type === 'CONNECTOR' && visible(layer)) connectors.set(layer.id,layer);
  const links = new Map();
  function add(from,to,signal) {
    if (from !== to && (from || to)) links.set([from,to,signal].join(':'),{from,to,signal});
  }
  for (const [from,dest] of reactions) if (screenByNode.has(dest)) add(from,screenByNode.get(dest),'prototype');
  for (const line of connectors.values()) {
    add(screenByNode.get(line.connectorStart?.endpointNodeId) || null,
      screenByNode.get(line.connectorEnd?.endpointNodeId) || null,'connector');
  }
  const name = roots.length === 1 ? clean(roots[0].name).slice(0,240) : 'Выделение · '+screens.length+' экранов';
  const snapshot = {name:name || 'Выбранный флоу',screens,links:Array.from(links.values()),notes};
  if (links.size > 160 || JSON.stringify(snapshot).length > 65000) fail('TASK_PASSPORT_CAPTURE_LIMIT');
  const capture = {page,roots,key:roots.map(n => n.id).join(','),screenIds:ordered.map(({node}) => node.id),snapshot,
    fileKey:api.fileKey || null};
  if (review) { capture.nodes = ordered.map(({node}) => node); capture.reviewTexts = reviewTexts; }
  if (rawReview) capture.rawReviewTexts = rawReviewTexts;
  return capture;
}

function ownFrame(page, key) {
  const found = page.children.filter(node => node.type === 'FRAME' &&
    node.getSharedPluginData(NS,'type') === TYPE && node.getSharedPluginData(NS,'flow') === key);
  if (found.length > 1) fail('TASK_PASSPORT_FRAME_CONFLICT');
  return found[0] || null;
}

function screenMap(capture) {
  return capture.snapshot.screens.map((screen,index) => ({snapshotId:screen.id,nodeId:capture.screenIds[index]}));
}
function scopeDigest(capture, hash) {
  const proof = [capture.fileKey,capture.page.id,capture.key,capture.screenIds,capture.snapshot];
  if (capture.original) proof.push(capture.original);
  return hash(proof);
}
function bodyDigest(body, hash) {
  // Only the owned, flat passport content participates in the proof.
  const line = node => [node.type,node.type === 'TEXT' ? node.characters : node.name,visible(node),
    node.getSharedPluginData(NS,'review-field')];
  if (body.getSharedPluginData(NS,'body') === EDITORIAL_BODY) {
    const tree = node => [line(node),(node.children || []).map(tree)];
    return hash(tree(body));
  }
  return hash([line(body),body.children.map(node => [line(node),node.type === 'FRAME' ? node.children.map(line) : []])]);
}
function passportBodyWire(body) {
  try { return JSON.parse(body?.getPluginData?.(EDITORIAL_DATA) || 'null')?.schemaVersion; }
  catch { return undefined; }
}
function editablePassportBodySeal(body,hash) {
  const raw = body?.getPluginData?.(EDITORIAL_DATA);
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw);
    if (![WIRE_V2,WIRE_V3,WIRE_V4].includes(saved?.schemaVersion) || saved.bodyDigest !== bodyDigest(body,hash)) return null;
    return {
      refresh() {
        body.setPluginData(EDITORIAL_DATA,JSON.stringify(Object.assign({},saved,{bodyDigest:bodyDigest(body,hash)})));
      },
      restore() { body.setPluginData(EDITORIAL_DATA,raw); },
    };
  } catch { return null; }
}
function readPassportEditorialContext(body, capture, hash) {
  try {
    const marker = body?.getSharedPluginData(NS,'body');
    if (marker === (capture.original ? EDITORIAL_BODY : BODY)) {
      const saved = JSON.parse(body.getPluginData(EDITORIAL_DATA));
      const expected = screenMap(capture);
      if (saved?.schemaVersion === WIRE_V2 && saved.scopeDigest === scopeDigest(capture,hash) &&
          saved.bodyDigest === bodyDigest(body,hash) && JSON.stringify(saved.screenMap) === JSON.stringify(expected) &&
          editorialContextValid(saved.editorialContext,capture.snapshot)) {
        return {editorialContext:saved.editorialContext,screenMap:expected};
      }
    }
  } catch {}
  return {editorialContext:{readiness:'unknown',
    fields:Object.fromEntries(Object.keys(EDITORIAL_FIELDS).map(field => [field,'unknown'])),links:[]},screenMap:[]};
}

function render(api, capture, result, fonts, version, hash) {
  const {page,key,snapshot,roots} = capture;
  const existing = ownFrame(page,key);
  if (existing?.locked) fail('TASK_PASSPORT_WRITE_FAILED');
  const previous = existing?.children.find(node => [BODY,EDITORIAL_BODY].includes(node.getSharedPluginData(NS,'body')));
  if (existing && !previous) fail('TASK_PASSPORT_FRAME_CONFLICT');
  const boundsOfFlow = bounds(roots);
  let frame = existing, body = null;
  function stack(name, spacing) {
    const node = api.createFrame();
    node.name = name;
    node.layoutMode = 'VERTICAL';
    node.primaryAxisSizingMode = 'AUTO';
    node.counterAxisSizingMode = 'FIXED';
    node.itemSpacing = spacing;
    node.fills = [];
    return node;
  }
  function line(parent, text, size, emphasis, muted = false) {
    const node = api.createText();
    parent.appendChild(node);
    node.fontName = emphasis ? fonts.medium : fonts.regular;
    node.characters = text;
    node.fontSize = size;
    node.fills = muted ? color(.37,.38,.42) : color(.09,.09,.11);
    node.textAutoResize = 'HEIGHT';
    node.layoutSizingHorizontal = 'FILL';
    return node;
  }
  try {
    body = stack('Содержание паспорта',12);
    body.setSharedPluginData(NS,'body',BODY);
    body.resize(existing ? existing.width : WIDTH,1);
    body.layoutSizingVertical = 'HUG';
    body.paddingLeft = body.paddingRight = body.paddingTop = body.paddingBottom = 32;
    line(body,'Паспорт задачи',28,true);
    line(body,snapshot.name,16,false,true);
    for (const section of result.sections) {
      const container = stack(section.title,8);
      body.appendChild(container);
      container.layoutSizingHorizontal = 'FILL';
      container.paddingTop = 10;
      line(container,section.title,18,true);
      for (const row of section.rows) {
        line(container,row.label,13,true,true);
        for (const item of row.items) {
          const source = itemSource(item);
          const value = line(container,item.value,15,false);
          const field = reviewFieldForLabel(row.label);
          if (field) value.setSharedPluginData(NS,'review-field',field);
          if (source) line(container,source,12,false,true);
        }
      }
    }
    if (version === WIRE_V2) {
      const metadata = {schemaVersion:WIRE_V2,scopeDigest:scopeDigest(capture,hash),bodyDigest:bodyDigest(body,hash),
        screenMap:screenMap(capture),editorialContext:result.editorialContext};
      const encoded = JSON.stringify(metadata);
      body.setPluginData(EDITORIAL_DATA,encoded);
      if (body.getPluginData(EDITORIAL_DATA) !== encoded ||
          readPassportEditorialContext(body,capture,hash).editorialContext.readiness === 'unknown') fail('TASK_PASSPORT_WRITE_FAILED');
    }
    if (!frame) {
      frame = stack('Паспорт задачи — '+snapshot.name,0);
      frame.resize(WIDTH,1);
      frame.layoutSizingVertical = 'HUG';
      frame.x = Math.min(...boundsOfFlow.map(b => b.x))-WIDTH-96;
      frame.y = Math.min(...boundsOfFlow.map(b => b.y));
      frame.cornerRadius = 24;
      frame.fills = color(1,1,1);
      frame.strokes = color(.9,.9,.92);
      frame.setSharedPluginData(NS,'type',TYPE);
      frame.setSharedPluginData(NS,'flow',key);
    }
    if (previous) frame.insertChild(frame.children.indexOf(previous),body);
    else frame.appendChild(body);
    if (body.parent !== frame || frame.parent !== page || frame.removed || !body.children.length) fail('TASK_PASSPORT_WRITE_FAILED');
    if (previous) previous.remove();
    return {frameId:frame.id,updated:!!existing};
  } catch (error) {
    if (!existing && frame && !frame.removed) frame.remove();
    if (body && !body.removed) body.remove();
    throw error;
  }
}

function commitEditorialPassport(api, capture, result, staged, hash, version) {
  const {page,key} = capture;
  staged.setSharedPluginData(NS,'type','');
  staged.setSharedPluginData(NS,'flow','');
  let frame = ownFrame(page,key);
  const existing = frame;
  const bodies = frame?.children.filter(node => [BODY,EDITORIAL_BODY].includes(node.getSharedPluginData(NS,'body')));
  if (frame?.locked) fail('TASK_PASSPORT_WRITE_FAILED');
  if (frame && bodies.length !== 1) fail('TASK_PASSPORT_FRAME_CONFLICT');
  const previous = bodies?.[0];

  staged.setSharedPluginData(NS,'body',EDITORIAL_BODY);
  staged.name = 'Содержание паспорта';
  staged.visible = true;
  const encoded = JSON.stringify({schemaVersion:version,scopeDigest:scopeDigest(capture,hash),
    bodyDigest:bodyDigest(staged,hash),screenMap:screenMap(capture),editorialContext:result.editorialContext || null});
  staged.setPluginData(EDITORIAL_DATA,encoded);
  if (staged.getPluginData(EDITORIAL_DATA) !== encoded ||
      version===WIRE_V2 && readPassportEditorialContext(staged,capture,hash).editorialContext.readiness === 'unknown')
    fail('TASK_PASSPORT_WRITE_FAILED');
  try {
    if (!frame) {
      frame = api.createFrame();
      frame.name = 'Паспорт задачи — '+capture.snapshot.name;
      frame.setSharedPluginData(NS,'type',TYPE);
      frame.setSharedPluginData(NS,'flow',key);
      frame.layoutMode = 'VERTICAL';
      frame.primaryAxisSizingMode = frame.counterAxisSizingMode = 'AUTO';
      frame.fills = [];
      frame.x = staged.x;
      frame.y = staged.y;
      if (frame.parent!==page) page.appendChild(frame);
    }
    if (previous) frame.insertChild(frame.children.indexOf(previous),staged);
    else frame.appendChild(staged);
    if (staged.parent !== frame || frame.parent !== page) fail('TASK_PASSPORT_WRITE_FAILED');
    if (previous) previous.remove();
    return {frameId:frame.id,updated:!!existing};
  } catch (error) {
    if (!existing && frame && !frame.removed) frame.remove();
    throw error;
  }
}

function createTaskPassportBridge({api,hash,post,isBusy = () => false,onMutation = () => {},scripts = editorialScripts}) {
  let session = null, request = null, saving = false;
  const digest = capture => scopeDigest(capture,hash);
  const originalFor=version=>version===WIRE_V4 ? scripts?.passportV07 : scripts?.originals;
  function captureFor(version,selection,edition,bound) {
    if (originalWire(version)) {
      const original=originalFor(version);
      if (!original || edition && original.revision!==edition) fail('TASK_PASSPORT_INCOMPATIBLE');
      if (bound) {
        if (bound.roots.some(node=>node.removed || node!==bound.page && !visibleOnPage(node,bound.page)))
          fail('TASK_PASSPORT_STALE');
        return collectOriginalPassport(api,bound.roots,original.passportCollect,bound);
      }
      const roots=selectedRoots(api.currentPage,selection).filter(node=>node.getSharedPluginData?.(NS,'type')!==TYPE);
      if (!roots.length) fail('TASK_PASSPORT_SELECTION_REQUIRED');
      return collectOriginalPassport(api,roots,original.passportCollect);
    }
    return version===WIRE_V2 && scripts ? captureEditorialPassport(api,scripts,selection) : captureFlow(api,{selection});
  }
  async function verify(expected) {
    let current;
    try {
      if (![expected.capture.page,expected.anchorPage].includes(api.currentPage) ||
          (api.fileKey || null) !== expected.capture.fileKey) fail('TASK_PASSPORT_STALE');
      current = await captureFor(expected.version,expected.capture.roots,expected.edition,expected.bound);
    } catch { fail('TASK_PASSPORT_STALE'); }
    if (current.page.id !== expected.capture.page.id || current.key !== expected.capture.key ||
        digest(current) !== expected.digest || session !== expected || isBusy()) fail('TASK_PASSPORT_STALE');
    return current;
  }
  async function respond(message) {
    const {requestId, operation, payload} = message;
    const type = 'task-passport-reply';
    try {
      const version = message.schemaVersion;
      if (![WIRE,WIRE_V2,WIRE_V3,WIRE_V4].includes(version)) fail('TASK_PASSPORT_INCOMPATIBLE');
      if (operation==='capabilities') {
        post({type,requestId,result:{originalsRevision:scripts?.originals?.revision || null,
          ...(scripts?.passportV07 ? {passportV07Revision:scripts.passportV07.revision} : {})}});
        return;
      }
      if (operation==='cancel') {
        if (request?.id===payload?.captureId) request=null;
        if (session?.id===payload?.captureId) session=null;
        return;
      }
      if (saving || (operation !== 'capture' && isBusy())) fail('TASK_PASSPORT_BUSY');
      if (operation === 'focus') {
        const expected = session;
        if (!expected || expected.id !== payload?.captureId || expected.version !== version) fail('TASK_PASSPORT_STALE');
        const ids = payload.target === 'flow' ? (expected.capture.roots[0]===expected.capture.page ?
          expected.capture.screenIds : expected.capture.roots.map(node => node.id)) :
          payload.target === 'passport' && expected.savedFrameId ? [expected.savedFrameId] : [];
        const page = expected.capture.page;
        const nodes = await Promise.all(ids.map(id => api.getNodeByIdAsync(id)));
        if (session !== expected || !nodes.length || nodes.some(node => !currentPageTarget(node,page.id) || !visibleRoot(node)))
          fail('TASK_PASSPORT_TARGET_UNAVAILABLE');
        if (api.currentPage !== page) await api.setCurrentPageAsync(page);
        if (session !== expected || api.currentPage !== page ||
            nodes.some(node => !currentPageTarget(node,page.id) || !visibleRoot(node))) fail('TASK_PASSPORT_TARGET_UNAVAILABLE');
        api.viewport.scrollAndZoomIntoView(nodes);
        post({type,requestId,result:{focused:true}});
        return;
      }
      if (operation === 'capture') {
        session = null;
        const pending = {id:requestId};
        request = pending;
        const page = api.currentPage;
        const fileKey=api.fileKey || null;
        const guard=()=>{if (request!==pending || api.currentPage!==page || (api.fileKey || null)!==fileKey)
          fail('TASK_PASSPORT_STALE');};
        const edition=version===WIRE_V4 ? payload?.originalRevision : undefined;
        if (version===WIRE_V4 && (edition!==PASSPORT_V07_REVISION || originalFor(version)?.revision!==edition))
          fail('TASK_PASSPORT_INCOMPATIBLE');
        const scope = payload?.scope;
        let selection = Array.from(page.selection);
        if (scope) {
          if (scope.pageId !== page.id || !Array.isArray(scope.rootIds) || !scope.rootIds.length ||
              scope.rootIds.some(id => typeof id !== 'string' || !id)) fail('TASK_PASSPORT_STALE');
          selection = await Promise.all(scope.rootIds.map(id => api.getNodeByIdAsync(id)));
          if (selection.some(node => !currentPageTarget(node,page.id) || !visibleRoot(node))) fail('TASK_PASSPORT_STALE');
        }
        guard();
        const bound=edition===PASSPORT_V07_REVISION ? await resolvePassportScope(api,page,selection,payload?.link,guard) : null;
        guard();
        if (bound?.issue) return post({type,requestId,result:{scopeIssue:bound.issue,scopePages:bound.pages}});
        const capture = await captureFor(version,selection,edition,bound);
        guard();
        const proof=digest(capture);
        const result={captureId:requestId,snapshot:capture.snapshot};
        if (originalWire(version)) {
          const screenshots=await originalImages(api,capture.nodes,guard);
          const current=await captureFor(version,capture.roots,edition,bound);
          guard();
          if (digest(current)!==proof) fail('TASK_PASSPORT_STALE');
          result.flow=capture.original;
          result.screenshots=screenshots;
          result.scope={fileKey:capture.fileKey,pageId:capture.page.id,rootIds:capture.roots.map(node=>node.id),
            screenIds:capture.screenIds,revision:proof};
        }
        session = {id:requestId,version,capture,digest:proof,edition,bound,anchorPage:page};
        post({type,requestId,result});
        return;
      }
      if (operation !== 'save' || !session || session.version !== version || payload?.captureId !== session.id ||
          payload.result?.status !== 'draft' || (originalWire(version) ?
            !originalPassportValid(payload.result.passport,session.capture.original.flowIds,version) :
            !resultValid(payload.result,version,session.capture.snapshot))) fail('TASK_PASSPORT_STALE');
      const expected = session;
      saving = true;
      try {
        let result;
        if (expected.capture.original) {
          const current = await verify(expected);
          const draw=originalWire(version) ? originalFor(version).passportRender : scripts.render;
          result = await renderPassport(api,current,payload.result,draw,async staged => {
            const fresh = await verify(expected);
            return commitEditorialPassport(api,fresh,payload.result,staged,hash,version);
          });
        } else {
          const fonts = { regular:{family:'Inter',style:'Regular'}, medium:{family:'Inter',style:'Medium'} };
          await Promise.all(Object.values(fonts).map(font => api.loadFontAsync(font)));
          const current = await verify(expected);
          result = render(api,current,payload.result,fonts,version,hash);
        }
        expected.savedFrameId = result.frameId;
        onMutation();
        post({type,requestId,result});
      } finally { saving = false; }
    } catch (error) {
      post({type,requestId,error:/^TASK_PASSPORT_[A-Z_]+$/.test(error?.message || '') ? error.message : 'TASK_PASSPORT_WRITE_FAILED'});
    }
  }
  return {
    accept(message) {
      if (message?.type !== 'task-passport-request') return false;
      if (typeof message.requestId === 'string' && /^[a-z0-9-]{8,120}$/i.test(message.requestId)) void respond(message);
      return true;
    },
    busy: () => saving,
  };
}

module.exports = { createTaskPassportBridge, captureFlow, captureEditorialPassport, readPassportEditorialContext,
  editablePassportBodySeal, passportBodyWire, EDITORIAL_BODY };
