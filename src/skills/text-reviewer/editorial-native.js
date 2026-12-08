const {originalReadApi,originalScreens,originalImages,pngSize,visibleOnPage}=require('../task-passport/editorial-native');
const {NS}=require('./protocol');
const {REVIEWER_CURRENT_REVISION}=require('../shared/editorial-profile');
const fail=code=>{throw Error(code);};
const tag=(node,key)=>node.getSharedPluginData?.(NS,key) || '';
const summaryType='text-review-summary', screenType='text-review-screen';
const passportType='task-passport';
const passportName=/^Паспорт задачи(?:\s|$)/iu;
const isPassportFrame=node=>node.type==='FRAME' && (tag(node,'type')===passportType || passportName.test(node.name));
const cardProperties=['layoutMode','itemSpacing','paddingLeft','paddingRight','paddingTop','paddingBottom',
  'fills','strokes','strokeWeight','cornerRadius'];

function cardGeometry(frame) {
  const {x,y,width,height,primaryAxisSizingMode,counterAxisSizingMode}=frame;
  return {x,y,width,height,primaryAxisSizingMode,counterAxisSizingMode,
    properties:Object.fromEntries(cardProperties.filter(key=>frame[key]!==undefined).map(key=>[key,frame[key]]))};
}

function positionCard(frame,x,y) {
  if (!frame.parent?.layoutMode || frame.parent.layoutMode==='NONE' || frame.layoutPositioning==='ABSOLUTE') {
    frame.x=x;
    frame.y=y;
  }
}

function applyCardGeometry(frame,geometry) {
  Object.assign(frame,geometry.properties);
  if (frame.width!==geometry.width || frame.height!==geometry.height) frame.resize(geometry.width,geometry.height);
  if (geometry.primaryAxisSizingMode!==undefined) frame.primaryAxisSizingMode=geometry.primaryAxisSizingMode;
  if (geometry.counterAxisSizingMode!==undefined) frame.counterAxisSizingMode=geometry.counterAxisSizingMode;
  positionCard(frame,geometry.x,geometry.y);
}

function reviewLabel(record,fallback) {
  return typeof record.name==='string' && record.name.trim() ? record : Object.assign({},record,{name:fallback});
}

async function collectOriginalReview(api,binding,collect,passport,textIds=[]) {
  const {page,selection,fileKey}=binding;
  if (api.currentPage!==page || (api.fileKey || null)!==fileKey ||
      !selection.length || selection.some(node=>!visibleOnPage(node,page)) ||
      passport && (!visibleOnPage(passport,page) || !isPassportFrame(passport))) fail('TEXT_REVIEWER_STALE');
  const selectedPassports=selection.filter(isPassportFrame);
  const containers=selection.filter(node=>!isPassportFrame(node) && ![summaryType,screenType].includes(tag(node,'type')));
  const root=containers[0];
  // The original name fallback treats a selected container called «Паспорт задачи» as a passport.
  const byId=containers.length===1 && selectedPassports.length<=1 &&
    ['SECTION','GROUP'].includes(root.type) && /^Паспорт задачи/iu.test(root.name);
  const selectedPassport=passport || (byId ? selectedPassports[0] : undefined);
  const collected=JSON.parse(await collect(originalReadApi(api,selection,{
    reviewer:true,passport:selectedPassport,source:byId?'link':'selection',
  }),selectedPassport?.id ?? null,textIds,byId?root.id:null));
  if (api.currentPage!==page || (api.fileKey || null)!==fileKey) fail('TEXT_REVIEWER_STALE');
  if (!collected.screens?.length) return null;
  const original=binding.edition?.revision===REVIEWER_CURRENT_REVISION ? Object.assign({},collected,{
    section:reviewLabel(collected.section,'Выбранный флоу'),
    screens:collected.screens.map((record,index)=>reviewLabel(record,'Экран '+(index+1))),
  }) : collected;
  const roots=selection.filter(node=>!original.passportCandidates.some(item=>item.id===node.id) &&
    ![passportType,summaryType,screenType].includes(tag(node,'type')));
  const nodes=await originalScreens(api,roots,original,page,'TEXT_REVIEWER_STALE');
  return {page,roots,original,nodes};
}

async function captureOriginalReviewImages(api,capture,guard,includeSection) {
  const {roots,nodes,original}=capture;
  if (!includeSection) return {screenshots:await originalImages(api,nodes,guard)};
  const sectionId=original.section.id;
  guard();
  let section=roots.find(node=>node.id===sectionId);
  if (!section) {
    try { section=await api.getNodeByIdAsync?.(sectionId); }
    catch { guard(); }
  }
  async function shot(node) {
    guard();
    let reason='Этот объект нельзя экспортировать из Figma.';
    if (typeof node?.exportAsync==='function') {
      try {
        const png=await node.exportAsync({format:'PNG',constraint:{type:'SCALE',value:1}});
        guard();
        if (pngSize(png)) return {status:'available',image:'data:image/png;base64,'+api.base64Encode(png),reason:null};
        reason='Figma не вернула корректный PNG.';
      } catch {
        guard();
        reason='Figma не смогла экспортировать снимок.';
      }
    }
    return {status:'unavailable',image:null,reason};
  }
  const sectionImage={sectionId,...await shot(section)};
  const screenshots=[];
  for (const node of nodes) screenshots.push({screenId:node.id,...await shot(node)});
  return {screenshots,sectionImage};
}

async function renderOriginalReview(api,capture,review,renderer,beforeCommit,metadata=null) {
  const {page,nodes}=capture;
  const ids=nodes.map(node=>node.id);
  if (!ids.length || review.screenIds.length!==ids.length || ids.some((id,index)=>review.screenIds[index]!==id))
    fail('TEXT_REVIEWER_STALE');
  const key=ids.slice().sort().join(','), summaryKey='summary/'+key;
  const keys=new Set([summaryKey,...ids.map(id=>'screen/'+id)]);
  const ownerKey=node=>tag(node,'type')===summaryType ? 'summary/'+tag(node,'screens') :
    tag(node,'type')===screenType ? 'screen/'+tag(node,'screen') : '';
  const ownedCard=node=>node.type==='FRAME' && tag(node,'type')===screenType && keys.has(ownerKey(node));
  const persisted=()=>{
    const summaries=page.children.filter(node=>node.type==='FRAME' && ownerKey(node)===summaryKey);
    const detached=container=>container.children.flatMap(node=>ownedCard(node) ? [node] :
      ['SECTION','GROUP'].includes(node.type) ? detached(node) : []);
    return summaries.concat(summaries.flatMap(frame=>frame.children.filter(ownedCard)),detached(page));
  };
  const previous=persisted(), staged=[], created=[], applied=[], moved=[];
  const owned=new Map(previous.map(node=>[ownerKey(node),node]));
  if (owned.size!==previous.length || previous.some(node=>node.locked)) fail('TEXT_REVIEWER_WRITE_FAILED');
  const snapshot=node=>[node.id,node.parent.id,node.layoutPositioning,ownerKey(node),node.name,tag(node,'state'),
    node.children.map(child=>child.id),cardGeometry(node)];
  const records=previous.map(snapshot);
  const makeFrame=()=>{
    const frame=api.createFrame();created.push(frame);return frame;
  };
  const addRoot=frame=>{
    frame.visible=false;
    page.appendChild(frame);
    staged.push(frame);
  };
  try {
    for(const prior of previous) {
      const frame=makeFrame();
      addRoot(frame);
      for(const field of ['type','screens','screen']) frame.setSharedPluginData(NS,field,tag(prior,field));
      frame.x=prior.x;frame.y=prior.y;
    }
    const virtualPage={type:'PAGE',children:staged,appendChild:addRoot};
    const lookup=new Map(nodes.map(node=>[node.id,node]));
    const result=JSON.parse(await renderer({
      async getNodeByIdAsync(id) {
        const node=lookup.get(id);
        return node && {id:node.id,name:node.name,type:node.type,parent:virtualPage,absoluteBoundingBox:node.absoluteBoundingBox};
      },
      loadFontAsync:font=>api.loadFontAsync(font),
      createFrame:makeFrame,
      createText() {
        const text=api.createText();created.push(text);return text;
      },
    },review));
    const summary=staged.find(node=>node.id===result.summaryId && tag(node,'type')===summaryType && tag(node,'screens')===key);
    if (!result.ok || !summary || staged.length!==result.screenFrames+1 ||
        staged.some(node=>node.parent!==page || !keys.has(ownerKey(node)) || !node.children.length) ||
        new Set(staged.map(ownerKey)).size!==staged.length) fail('TEXT_REVIEWER_WRITE_FAILED');
    if (metadata) {
      const previousState=capture.original.previous?.state;
      const originalState=JSON.parse(tag(summary,'state'));
      summary.setSharedPluginData(NS,'state',JSON.stringify(Object.assign({},previousState,originalState,{apolloReviewV4:metadata})));
    }
    const byKey=new Map(staged.map(frame=>[ownerKey(frame),frame]));
    const cards=ids.map(id=>byKey.get('screen/'+id)).filter(Boolean);
    const width=Math.max(summary.width,...cards.map(card=>card.width+summary.paddingLeft+summary.paddingRight));
    if (width!==summary.width) summary.resize(width,summary.height);
    for (const frame of staged) frame.primaryAxisSizingMode='AUTO';
    await beforeCommit();
    const current=persisted().filter(node=>!staged.includes(node));
    const currentRecords=current.map(snapshot);
    if (JSON.stringify(currentRecords)!==JSON.stringify(records) ||
        current.some((node,index)=>node!==previous[index] || node.locked)) fail('TEXT_REVIEWER_STALE');
    const report=owned.get(summaryKey) || summary;
    for(const frame of staged) {
      const prior=owned.get(ownerKey(frame));
      if (!prior) continue;
      const oldChildren=Array.from(prior.children), newChildren=Array.from(frame.children);
      const {name}=prior, state=tag(prior,'state');
      const geometry=cardGeometry(prior), stagedGeometry=cardGeometry(frame);
      applied.push({prior,frame,newChildren,name,state,oldChildren,geometry});
      for(const child of oldChildren) {
        if (prior!==report || !ownedCard(child)) frame.appendChild(child);
      }
      for(const child of newChildren) prior.appendChild(child);
      applyCardGeometry(prior,stagedGeometry);
      prior.name=frame.name;
      if (prior===owned.get(summaryKey)) prior.setSharedPluginData(NS,'state',tag(frame,'state'));
    }
    for(const frame of cards) {
      const prior=owned.get(ownerKey(frame));
      const card=prior || frame;
      if (prior) {
        const {parent,x,y,layoutPositioning}=card;
        moved.push({card,parent,index:parent.children.indexOf(card),x,y,layoutPositioning});
      }
      report.appendChild(card);
      card.layoutPositioning='AUTO';
    }
    for(const frame of staged) if (!owned.has(ownerKey(frame))) frame.visible=true;
  } catch (error) {
    for (const {card,parent,index,x,y,layoutPositioning} of moved.reverse()) {
      try {
        parent.insertChild(index,card);
        if (layoutPositioning!==undefined) card.layoutPositioning=layoutPositioning;
        positionCard(card,x,y);
      } catch { /* Continue restoring the remaining original frames. */ }
    }
    for(const {prior,frame,newChildren,name,state,oldChildren,geometry} of applied.reverse()) {
      try {
        for(const child of oldChildren) prior.appendChild(child);
        for(const child of newChildren) if (child.parent===prior) frame.appendChild(child);
        applyCardGeometry(prior,geometry);
        prior.name=name;
        if (prior===owned.get(summaryKey)) prior.setSharedPluginData(NS,'state',state);
      } catch { /* Remove staged nodes below even if Figma already removed an owned frame. */ }
    }
    for(const node of created.reverse()) if (!node.removed) node.remove();
    throw error;
  }
  for(const {frame} of applied) frame.remove();
  return {frameId:(owned.get(summaryKey) || staged.find(node=>ownerKey(node)===summaryKey)).id};
}

module.exports={collectOriginalReview,captureOriginalReviewImages,renderOriginalReview};
