const {captureFlow,captureEditorialPassport,readPassportEditorialContext,editablePassportBodySeal,passportBodyWire,EDITORIAL_BODY} = require('../task-passport/native');
const {WIRE_V4:SPARSE_PASSPORT}=require('../task-passport/protocol');
const {boundedRead,parallel} = require('../../document-audit/reads');
const {currentPageTarget} = require('../../canvas-target');
const p = require('./protocol');
const editorialScripts=require('../task-passport/editorial-scripts');
const {collectOriginalReview,captureOriginalReviewImages,renderOriginalReview}=require('./editorial-native');
const {originalReviewPresentation}=require('./review-original');
const clarifications = require('./passport-clarifications');
const {NS,TYPE,clean} = p;
const BODY = 'apollo-text-review-body-v1';
const BODY_V2 = 'apollo-text-review-body-v2';
const otherReviewTypes = new Set([TYPE,'text-review','text-review-summary','text-review-screen']);
const tag = (node,key) => node.getSharedPluginData?.(NS,key) || '';
const visible = node => !node.removed && node.visible !== false && node.opacity !== 0;
const text = node => node?.type === 'TEXT' && visible(node) ? clean(node.characters) : '';
const passportNode = node => node.type === 'FRAME' && (tag(node,'type') === 'task-passport' || /^Паспорт задачи(?:\s|$)/iu.test(node.name));
const fix = error => { throw Error(error); };

const missingValue = /^Нужно заполнить(?:\s|$)/iu;
const hypothesis = /^Гипотеза(?:\s*[-—]|$)/iu;
const provenance = /^(?:Из брифа|Из макета|Гипотеза(?:\s*[-—].*)?|Нужно заполнить|Уточнение дизайнера)$/iu;

function passportLines(frame) {
  const findBody = marker => frame.children.find(child => tag(child,'body')===marker && visible(child));
  const flat = findBody('apollo-body-v1');
  const body = flat || findBody(EDITORIAL_BODY) ||
    frame.children.find(child => child.name === 'Содержание паспорта' && visible(child)) || frame;
  const lines = [];
  for (const section of body.children || []) {
    if (section.type !== 'FRAME' || !visible(section)) continue;
    if (flat) {
      let field;
      for (const [index,layer] of section.children.entries()) {
        const label = text(layer), marked = tag(layer,'review-field');
        if (layer.type !== 'TEXT' || !visible(layer)) continue;
        if (!marked && layer.fontSize === 13) {field = p.fieldForLabel(label);continue;}
        if (marked && !Object.prototype.hasOwnProperty.call(p.LABELS,marked)) continue;
        if (!marked && (!field || layer.fontSize !== 15)) continue;
        const next = section.children[index+1];
        const source = next?.fontSize===12 && provenance.test(text(next)) ? next : null;
        lines.push({field:marked || field,layer,source});
      }
      continue;
    }
    for (const row of section.children || []) {
      if (row.type !== 'FRAME' || !visible(row)) continue;
      const [header,...values] = row.children || [];
      const label = (header?.children || []).map(text).find(Boolean);
      const field = p.fieldForLabel(label);
      if (!field) continue;
      const source = (header?.children || []).flatMap(child=>child.children || []).find(child=>provenance.test(text(child)));
      for (const layer of values) {
        if (layer.type==='TEXT' && visible(layer)) lines.push({field,layer,source});
      }
    }
  }
  return {body,lines,sparse:passportBodyWire(body)===SPARSE_PASSPORT};
}

function readPassport(node,layout=node ? passportLines(node) : {lines:[]}) {
  const items = [], bad = new Set();
  for (const {field,layer,source} of layout.lines) {
    const value=text(layer);
    if (!value || missingValue.test(value) || missingValue.test(text(source))) {bad.add(field);continue;}
    if (/^Не указано$/iu.test(value)) continue;
    items.push({id:layer.id,field,text:value,hypothesis:hypothesis.test(text(source))});
  }
  return {items,missing:p.REQUIRED.filter(field => bad.has(field) ||
    !layout.sparse && !items.some(item => item.field === field))};
}

function ownFrame(page,key) {
  const found = page.children.filter(n => tag(n,'type') === TYPE && tag(n,'flow') === key);
  if (found.length > 1 || found.some(n => n.type !== 'FRAME')) fix('TEXT_REVIEWER_HISTORY_CONFLICT');
  return found[0] || null;
}

function bodyHistory(body,ids) {
  try {
    const chunks = Number(body.getPluginData('review-history-chunks'));
    if (!Number.isInteger(chunks) || chunks < 1 || chunks > 20) throw Error('Invalid history');
    const history = JSON.parse(Array.from({length:chunks},(_,i) => body.getPluginData('review-history-'+i)).join(''));
    const version = tag(body,'body') === BODY_V2 ? 2 : 1;
    if (history.version !== version || !p.historyValid(history,new Set(ids))) throw Error('Invalid history');
    return history;
  } catch { return fix('TEXT_REVIEWER_HISTORY_CONFLICT'); }
}

function historyOf(frame,ids,version) {
  if (!frame) return {body:null,history:null};
  const bodies = frame.children.filter(n => [BODY,BODY_V2].includes(tag(n,'body')));
  if (bodies.length !== 1 || version === p.WIRE && tag(bodies[0],'body') !== BODY) fix('TEXT_REVIEWER_HISTORY_CONFLICT');
  const body = bodies[0];
  return {body,history:bodyHistory(body,ids)};
}

function passportContext(api,bound,hash) {
  const {isV2,key,info,base,saved} = bound;
  const passport = saved?.passport || base;
  if (isV2) info.passportRevision = hash([api.fileKey || null,key,base,saved.block?.id || null,
    saved.conflict,Array.from(saved.rows),passport,bound.layout.lines.map(({field,layer,source})=>
      [field,layer.id,layer.characters,layer.locked,source?.id,source?.characters])]);
  if (passport.missing.length) {
    info.missing = passport.missing.map(field => p.LABELS[field]);
    if (!isV2 || !passport.items.some(item => p.REQUIRED.includes(item.field) && !item.hypothesis)) {
      return Object.assign(info,{status:'incomplete'});
    }
  }
  return Object.assign(info,{status:'ready'});
}

function reviewPassport(api,version,hash,binding,originalCapture) {
  const page = api.currentPage;
  if (binding && (binding.page !== page || binding.fileKey !== (api.fileKey || null))) fix('TEXT_REVIEWER_STALE');
  const nodes = binding?.selection || Array.from(page.selection);
  if (binding?.revision && nodes.some(node => !currentPageTarget(node,page.id) || !visible(node))) fix('TEXT_REVIEWER_STALE');
  const selected = nodes.filter(visible);
  const explicitly = binding?.passportFrame ? [binding.passportFrame] : selected.filter(passportNode);
  const selection = selected.filter(n => !passportNode(n) && !otherReviewTypes.has(tag(n,'type')));
  if (!selection.length) return {status:'selection'};
  const isV2 = version === p.WIRE_V2;
  const capture = originalCapture || captureFlow(api,{selection,review:true,rawReview:isV2});
  if (binding) {
    const revision = hash([capture.key,capture.screenIds,capture.snapshot,Array.from(capture.rawReviewTexts || [])]);
    if (binding.revision && binding.revision !== revision) fix('TEXT_REVIEWER_STALE');
    binding.revision = revision;
  }
  const ids = capture.screenIds.slice().sort();
  const candidates = explicitly.length ? explicitly : page.children.filter(n => {
    if (!passportNode(n) || !visible(n)) return false;
    const flow = tag(n,'flow');
    return flow === capture.key || flow === ids.join(',');
  });
  const info = {name:capture.snapshot.name,screens:ids.length};
  if (candidates.length > 1) return Object.assign(info,{status:'ambiguous'});
  if (!candidates.length) return Object.assign(info,{status:'missing'});
  const passportFrame = candidates[0];
  if (!passportNode(passportFrame) || !currentPageTarget(passportFrame,page.id) || !visible(passportFrame)) fix('TEXT_REVIEWER_STALE');
  if (binding) binding.passportFrame = passportFrame;
  const layout = passportLines(passportFrame), base = readPassport(passportFrame,layout);
  const key = [page.id,passportFrame.id,ids.join(',')].join('/');
  const saved = isV2 ? clarifications.read(passportFrame,base,layout.lines,hash) : null;
  const bound = {page,selection,capture,ids,info,key,passportFrame,base,saved,isV2,layout};
  passportContext(api,bound,hash);
  return bound;
}

function captureReview(api,version=p.WIRE,platform,hash,binding) {
  const bound = reviewPassport(api,version,hash,binding);
  if (!bound.passportFrame) return bound;
  const {page,selection,capture,ids,info,key,passportFrame,base,saved,isV2} = bound;
  if (info.status !== 'ready') return info;
  const passport = saved?.passport || base;
  const idMap = new Map(capture.snapshot.screens.map((s,index) => [s.id,capture.screenIds[index]]));
  const layout = new Map(capture.snapshot.screens.map((s,index) => [capture.screenIds[index],s.box]));
  const links = capture.snapshot.links.map(link => ({from:idMap.get(link.from) || null,to:idMap.get(link.to) || null,signal:link.signal}));
  const screens = capture.snapshot.screens.map((s,index) => {
    const id = capture.screenIds[index], texts = capture.reviewTexts.get(id);
    if (!isV2) return {id,name:s.name,texts};
    const raw = new Map(capture.rawReviewTexts.get(id));
    return {id,name:s.name,texts:texts.map(item => Object.assign({},item,{text:raw.get(item.id)}))};
  });
  if (passport.items.length > 75 || passport.items.some(item => item.text.length > p.PASSPORT_TEXT_MAX) ||
      screens.some(s => s.texts.length > 140 || s.texts.some(t => t.text.length > 1200)) ||
      screens.flatMap(s => s.texts).reduce((size,t) => size+t.text.length,0) > 36000) fix('TEXT_REVIEWER_CAPTURE_LIMIT');
  const existing = ownFrame(page,key), {body,history} = historyOf(existing,ids,version);
  const data = {name:info.name,screens,links,passport:passport.items,history};
  let editorialBody = null;
  if (isV2) {
    const scope = p.reviewScope(capture,platform,hash);
    if (!p.scopeValid(scope)) fix('TEXT_REVIEWER_CAPTURE_LIMIT');
    data.scope = scope;
    const passportBodies = passportFrame.children.filter(child => tag(child,'body') === 'apollo-body-v1' && visible(child));
    const originalBodies = passportFrame.children.filter(child => tag(child,'body') === EDITORIAL_BODY && visible(child));
    if (originalBodies.length === 1 && !passportBodies.length) editorialBody = originalBodies[0];
    data.passportEvidence = passportBodies.length === 1 && !originalBodies.length
      ? passportEvidence(passportBodies[0],capture,hash,ids) : null;
  }
  return {status:'ready',info, key, data, page, existing, body, nodes:capture.nodes, layout, editorialBody, selection, overrides:saved?.overrides};
}

function passportEvidence(body,capture,hash,reviewIds) {
  const {editorialContext:context,screenMap} = readPassportEditorialContext(body,capture,hash);
  if (context.readiness === 'unknown' || screenMap.length !== reviewIds.length ||
      screenMap.some(screen => !reviewIds.includes(screen.nodeId))) return null;
  const ids = new Map(screenMap.map(screen => [screen.snapshotId,screen.nodeId]));
  return {readiness:context.readiness,fields:context.fields,
    links:context.links.map(link => Object.assign({},link,{from:ids.get(link.from),to:ids.get(link.to)}))};
}

async function takeImages(api,capture,guard) {
  const images = new Map();
  let size = 0;
  await parallel(capture.nodes,2,async node => {
    guard();
    const png = await node.exportAsync({format:'PNG',constraint:{type:'SCALE',value:Math.min(1,1600/node.width,1600/node.height)}});
    guard();
    size += png.byteLength;
    if (!png.byteLength || png.byteLength > 2 * 1024 ** 2 || size > 8 * 1024 ** 2) fix('TEXT_REVIEWER_IMAGE_LIMIT');
    images.set(node.id,'data:image/png;base64,' + api.base64Encode(png));
  });
  return images;
}

const color = (r,g,b) => [{type:'SOLID',color:{r,g,b}}];
function place(capture,frame) {
  const {page,layout} = capture;
  const boxes = Array.from(layout.values());
  const right = Math.max(...boxes.map(([x,,w]) => x + w));
  const top = Math.min(...boxes.map(([,y]) => y));
  const occupied = page.children.filter(n => n !== frame && visible(n)).map(n => n.absoluteBoundingBox).filter(Boolean);
  let x = right+96;
  for (let i=0;i<=occupied.length;i++) {
    const overlap = occupied.filter(b => x < b.x+b.width+48 && x+frame.width+48 > b.x && top < b.y+b.height+48 && top+frame.height+48 > b.y);
    if (!overlap.length) { frame.x=x; frame.y=top; return; }
    x = Math.max(...overlap.map(b => b.x+b.width))+96;
  }
  fix('TEXT_REVIEWER_WRITE_FAILED');
}

function render(api,capture,result,fonts) {
  const {existing,body:prior,page,key} = capture;
  if (existing?.locked || prior?.locked) fix('TEXT_REVIEWER_WRITE_FAILED');
  const names = new Map(result.screens.map(s => [s.id,s.name]));
  const chunks = JSON.stringify(result.history).match(/[\s\S]{1,10000}/gu);
  const v2 = result.schemaVersion === p.WIRE_V2;
  if (chunks.length > 20) fix('TEXT_REVIEWER_HISTORY_LIMIT');
  let frame = existing, body, restoreHeight;
  const created = [];
  function stack(name,gap,padding = 0) {
    const node = api.createFrame(); created.push(node);
    node.name=name; node.layoutMode='VERTICAL'; node.itemSpacing=gap;
    node.paddingLeft=node.paddingRight=node.paddingTop=node.paddingBottom=padding;
    node.primaryAxisSizingMode='AUTO'; node.counterAxisSizingMode='FIXED'; node.fills=[];
    return node;
  }
  function fitHeight(node) {
    node.primaryAxisSizingMode='AUTO';
    node.layoutSizingVertical='HUG';
  }
  function line(parent,value,size = 15,headline = false) {
    const node=api.createText(); created.push(node); parent.appendChild(node);
    node.fontName=headline?fonts.medium:fonts.regular; node.characters=value; node.fontSize=size;
    node.textAutoResize='HEIGHT'; node.layoutSizingHorizontal='FILL';
    node.fills=color(.09,.09,.11);
  }
  function section(title) {
    const box=stack(title,10,24);
    body.appendChild(box); box.layoutSizingHorizontal='FILL'; box.cornerRadius=20; box.fills=color(1,1,1);
    line(box,title,20,true);
    return box;
  }
  try {
    body=stack('Содержание редакторского ревью',16);
    body.resize(existing?.width || 640,1);
    body.setSharedPluginData(NS,'body',v2?BODY_V2:BODY);
    body.setPluginData('review-history-chunks',String(chunks.length));
    for (const [index,chunk] of chunks.entries()) body.setPluginData('review-history-'+index,chunk);
    const head=section('Редакторское ревью');
    line(head,result.name+' · Запуск '+result.run,15);
    if (v2) {
      line(head,p.RECOMMENDATIONS[result.recommendation.status],28,true);
      line(head,p.readinessLabel(result.readiness),20,true);
      line(head,p.DECISIONS.pending,13);
      for (const reason of result.recommendation.reasons) line(head,reason.message,13);
      const gates=section('Основания рекомендации');
      for (const [name,label] of Object.entries(p.GATE_LABELS)) line(gates,label+' · '+(p.passedGate(result.gates[name].status)?'Подтверждено':'Требует проверки'),13);
    } else line(head,p.VERDICTS[result.verdict],28,true);
    line(head,`Важных — ${result.counts.red} · Рекомендаций — ${result.counts.yellow} · Требуют правки флоу — ${result.counts.nonText}`);
    for (const gap of result.gaps) line(head,gap,13);
    if (result.toFastTrack.length) {
      const next=section('До fast-track');
      for (const row of result.toFastTrack) line(next,names.get(row.screenId)+' — '+row.issue);
    }
    if (result.comparison) {
      const compared=section('С прошлого запуска');
      for (const [id,label] of Object.entries(p.CHANGES)) line(compared,label+' — '+result.comparison.counts[id]);
      line(compared,'Новых — '+result.comparison.newCount);
    }
    if (result.history.runs.length > 1) {
      const box=section('История запусков');
      for (const row of result.history.runs) {
        const entry=p.historyEntry(row);
        line(box,`${entry.run} · ${entry.date.slice(0,10)} · ${p.historyLabel(row)}`);
      }
      const stats=result.history.stats;
      line(box,`Дано — ${stats.given} · По рекомендации — ${stats.asRecommended} · По-своему — ${stats.ownWay} · Повторяются — ${result.history.open.filter(f => f.repeat).length}`);
    }
    const coverage=section('Покрытие паспорта');
    for (const row of result.coverage) {
      line(coverage,row.text,15,true);
      line(coverage,[p.COVERAGE[row.status],names.get(row.screenId),row.evidence].filter(Boolean).join(' · '),13);
    }
    for (const screen of result.screens) {
      const recommendations=result.findings.filter(f => f.screenId === screen.id);
      const changes=result.comparison?.changes.filter(f => f.screenId === screen.id) || [];
      if (!recommendations.length && !changes.length) continue;
      const box=section(screen.name);
      for (const f of recommendations) {
        line(box,[p.SIGNALS[f.signal],p.HOW[f.how],f.repeat?'Повтор':'' ].filter(Boolean).join(' · '),13,true);
        line(box,f.issue);
        line(box,f.evidence,13);
        if (f.variant) line(box,'Вариант — '+f.variant);
      }
      for (const f of changes.filter(item => item.status !== 'repeat')) line(box,p.CHANGES[f.status]+' — '+f.issue,13);
    }
    if (!frame) {
      frame=stack('Редакторское ревью — '+result.name,0);
      frame.resize(640,1);
      frame.setSharedPluginData(NS,'type',TYPE);
      frame.setSharedPluginData(NS,'flow',key);
    }
    if (JSON.stringify(bodyHistory(body,result.screens.map(s => s.id))) !== JSON.stringify(result.history)) fix('TEXT_REVIEWER_WRITE_FAILED');
    if (prior) frame.insertChild(frame.children.indexOf(prior),body);
    else frame.appendChild(body);
    if (body.parent !== frame || frame.parent !== page || !body.children.length) fix('TEXT_REVIEWER_WRITE_FAILED');
    fitHeight(body);
    if (!existing) {
      fitHeight(frame);
      place(capture,frame);
    } else if (frame.layoutMode==='VERTICAL' && frame.height===1 && prior?.height===1 &&
        prior.children.some(child=>child.height>1)) {
      const {width,height,primaryAxisSizingMode,layoutSizingVertical} = frame;
      restoreHeight = () => {
        frame.resize(width,height);
        frame.primaryAxisSizingMode=primaryAxisSizingMode;
        frame.layoutSizingVertical=layoutSizingVertical;
      };
      fitHeight(frame);
    }
    if (prior) prior.remove();
    return {frameId:frame.id};
  } catch (error) {
    for (const node of created.reverse()) if (!node.removed) node.remove();
    try { restoreHeight?.(); } catch {}
    throw error;
  }
}

function createTextReviewerBridge({api,post,hash,isBusy = () => false,onMutation = () => {},passportScripts}) {
  let session = null, saving = false, request = null, inspected = null, originalInspection = null;
  const scripts=passportScripts || editorialScripts;
  const originals=scripts?.originals;
  const reviewerCurrent=scripts?.reviewerCurrent;
  const digest = capture => hash([capture.key,Array.from(capture.layout),capture.info.passportRevision,capture.data]);
  const readContext = capture => capture.status === 'ready'
    ? Object.assign({},capture.info,{status:'ready',previous:!!capture.data.history}) : capture;
  const fonts={regular:{family:'Inter',style:'Regular'},medium:{family:'Inter',style:'Medium'}};

  async function readOriginal(binding,textIds) {
    const capture=await collectOriginalReview(api,binding,binding.edition.reviewCollect,binding.passportFrame,textIds);
    if (!capture) return {context:{status:'selection'}};
    const {original,nodes,roots}=capture;
    const context={name:original.section.name,screens:nodes.length,previous:!!original.previous};
    if (original.passportAmbiguous) {
      context.status='ambiguous';
      context.passportQuestion=original.passportQuestion;
      context.passportCandidates=original.passportCandidates;
      return {capture,context};
    }
    if (!original.passport) return {capture,context:Object.assign(context,{status:'missing'})};
    const passportFrame=await api.getNodeByIdAsync(original.passport.id);
    if (passportFrame?.id!==original.passport.id) fix('TEXT_REVIEWER_STALE');
    const screenIds=nodes.map(node=>node.id), key=roots.map(node=>node.id).sort().join(',');
    const proof=Object.assign({},original,{previous:null,name:context.name,
      screens:original.screens.map(({texts,...screen})=>screen)});
    const bound=reviewPassport(api,p.WIRE_V2,hash,Object.assign({},binding,{revision:null,passportFrame}),
      {key,screenIds,snapshot:proof});
    if (!bound.passportFrame) fix('TEXT_REVIEWER_STALE');
    return {capture,bound,context:Object.assign(context,bound.info)};
  }

  function matchingTextScope(capture,platform) {
    try {
      const facts=captureFlow(api,{selection:capture.roots,review:true,rawReview:true});
      const ids=new Set(capture.nodes.map(node=>node.id));
      if (facts.screenIds.length===ids.size && facts.screenIds.every(id=>ids.has(id))) return p.reviewScope(facts,platform,hash);
    } catch { /* Supplemental texts require a complete literal text fingerprint. */ }
    return null;
  }
  const textRevision=node=>hash(node.findAll(layer=>layer.type==='TEXT').map(layer=>[layer.id,layer.characters]));

  async function respondOriginal(version,operation,payload,requestId,reply) {
    const visual=version===p.WIRE_V4;
    const edition=visual ? reviewerCurrent : originals;
    if (!edition) fix('TEXT_REVIEWER_INCOMPATIBLE');
    if (operation==='inspect' || operation==='choose-passport') {
      const earlier=operation==='inspect' ? inspected : originalInspection;
      if (!earlier || earlier.id!==payload?.scopeId || operation==='choose-passport' && earlier.version!==version)
        fix('TEXT_REVIEWER_STALE');
      const binding=Object.assign({},earlier.binding,{edition});
      if (operation==='choose-passport') {
        if (!earlier.context?.passportCandidates?.some(item=>item.id===payload.passportId)) fix('TEXT_REVIEWER_STALE');
        const passportFrame=await api.getNodeByIdAsync(payload.passportId);
        if (!passportFrame || originalInspection!==earlier || passportFrame.id!==payload.passportId) fix('TEXT_REVIEWER_STALE');
        binding.passportFrame=passportFrame;
      }
      const {context}=await readOriginal(binding);
      if ((operation==='inspect' ? inspected : originalInspection)!==earlier) fix('TEXT_REVIEWER_STALE');
      originalInspection={id:requestId,version,binding,context};
      return reply(Object.assign({},context,{scopeId:requestId}));
    }
    if (operation==='capture') {
      const bound=originalInspection;
      if (!bound || bound.id!==payload?.scopeId || bound.version!==version) fix('TEXT_REVIEWER_STALE');
      const work={id:requestId,version};
      request=work;
      session=null;
      const current=await readOriginal(bound.binding);
      if (!current.capture || current.context.status==='ambiguous' || visual && current.context.status==='missing') return reply(current.context);
      if (payload.passportRevision && current.context.passportRevision!==payload.passportRevision) fix('TEXT_REVIEWER_STALE');
      const {capture}=current, {page,nodes,roots,original}=capture;
      const guard=()=>{if (request!==work || originalInspection!==bound || api.currentPage!==page ||
        (api.fileKey || null)!==bound.binding.fileKey) fix('TEXT_REVIEWER_STALE');};
      const proof=hash(original);
      const visualTextRevisions=visual ? new Map(nodes.map(node=>[node.id,textRevision(node)])) : null;
      const images=await captureOriginalReviewImages(api,capture,guard,visual);
      const fresh=await readOriginal(bound.binding);
      guard();
      if (!fresh.capture || hash(fresh.capture.original)!==proof ||
          fresh.context.passportRevision!==current.context.passportRevision) fix('TEXT_REVIEWER_STALE');
      const uxWriterScope=matchingTextScope(capture,payload.platform);
      session={id:requestId,version,platform:payload.platform,capture,expected:proof,
        binding:bound.binding,images:hash(images),imageReceipts:visual && {
          sectionImage:{image:!!images.sectionImage.image,reason:images.sectionImage.reason},
          screenshots:images.screenshots.map(({screenId,image,reason})=>({screenId,image:!!image,reason})),
        },passportRevision:current.context.passportRevision,visualTextRevisions,
        textScopeRevision:uxWriterScope?.scopeRevision};
      return reply({status:'ready',captureId:requestId,passportRevision:session.passportRevision,
        data:Object.assign({flow:original,uxWriterScope,scope:{fileKey:bound.binding.fileKey,pageId:page.id,
          rootIds:roots.map(node=>node.id),screenIds:nodes.map(node=>node.id),revision:proof}},images)});
    }
    const expected=session;
    if (!expected || expected.version!==version || expected.id!==payload?.captureId) fix('TEXT_REVIEWER_STALE');
    if (operation==='read-texts') {
      const {screenIds,revision}=payload;
      const originalIds=new Set(expected.capture.nodes.map(node=>node.id));
      if (revision!==expected.expected || !Array.isArray(screenIds) || !screenIds.length ||
          new Set(screenIds).size!==screenIds.length || screenIds.some(id=>!originalIds.has(id))) fix('TEXT_REVIEWER_STALE');
      const unavailable=()=>reply(screenIds.map(screenId=>({screenId,status:'unavailable',reason:'TEXTS_UNVERIFIED'})));
      const guard=()=>{if (session!==expected || api.currentPage!==expected.capture.page ||
        (api.fileKey || null)!==expected.binding.fileKey) fix('TEXT_REVIEWER_STALE');};
      guard();
      if (!visual) {
        const scope=matchingTextScope(expected.capture,expected.platform);
        if (!expected.textScopeRevision || !scope) return unavailable();
        if (scope.scopeRevision!==expected.textScopeRevision) fix('TEXT_REVIEWER_STALE');
      }
      const fresh=await readOriginal(expected.binding,screenIds);
      guard();
      if (!fresh.capture || fresh.context.passportRevision!==expected.passportRevision) fix('TEXT_REVIEWER_STALE');
      if (visual) {
        const requested=new Set(screenIds);
        if (fresh.capture.nodes.some(node=>requested.has(node.id) &&
            textRevision(node)!==expected.visualTextRevisions.get(node.id))) fix('TEXT_REVIEWER_STALE');
      } else {
        const scope=matchingTextScope(fresh.capture,expected.platform);
        if (!scope) return unavailable();
        if (scope.scopeRevision!==expected.textScopeRevision) fix('TEXT_REVIEWER_STALE');
      }
      const texts=new Map(fresh.capture.original.screens.map(({id,texts})=>[id,texts]));
      const base={...fresh.capture.original,screens:fresh.capture.original.screens.map(({texts,...screen})=>screen)};
      if (hash(base)!==expected.expected) fix('TEXT_REVIEWER_STALE');
      return reply(screenIds.map(screenId=>Array.isArray(texts.get(screenId)) ?
        {screenId,status:'available',texts:texts.get(screenId)} : {screenId,status:'unavailable',reason:'TEXTS_UNVERIFIED'}));
    }
    if (operation==='accept-original') {
      let output, renderInput;
      try {
        if (visual) renderInput=JSON.stringify(payload.renderInput);
        output=originalReviewPresentation(expected.capture,payload.review,edition,visual ?
          {renderInput,images:expected.imageReceipts} : null);
        if (visual && output.csv!==payload.csv) fix('TEXT_REVIEWER_RESPONSE_INVALID');
      }
      catch { fix('TEXT_REVIEWER_RESPONSE_INVALID'); }
      expected.review=payload.review;
      expected.renderInput=renderInput;
      if (visual) expected.reviewMetadata={run:payload.review.run,history:payload.review.history};
      return reply(output);
    }
    if (operation!=='save' || !expected.review || expected.review.verdict==='stopped' || expected.platform!==payload.platform)
      fix('TEXT_REVIEWER_STALE');
    if (isBusy()) fix('TEXT_REVIEWER_BUSY');
    const guard=()=>{if (session!==expected || isBusy() || api.currentPage!==expected.capture.page ||
      (api.fileKey || null)!==expected.binding.fileKey) fix('TEXT_REVIEWER_STALE');};
    if (expected.saved) {
      const frame=await api.getNodeByIdAsync(expected.saved.frameId);
      guard();
      if (!currentPageTarget(frame,api.currentPage.id) || tag(frame,'type')!=='text-review-summary') fix('TEXT_REVIEWER_STALE');
      return reply(expected.saved);
    }
    saving=true;
    try {
      const checkCurrent=async()=>{
        const read=await readOriginal(expected.binding);
        guard();
        if (!read.capture || hash(read.capture.original)!==expected.expected ||
            read.context.passportRevision!==expected.passportRevision) fix('TEXT_REVIEWER_STALE');
        return read.capture;
      };
      const current=await checkCurrent();
      if (hash(await captureOriginalReviewImages(api,current,guard,visual))!==expected.images) fix('TEXT_REVIEWER_STALE');
      const renderInput=visual ? JSON.parse(expected.renderInput) : expected.review;
      const saved=await renderOriginalReview(api,current,renderInput,edition.reviewRender,checkCurrent,expected.reviewMetadata);
      expected.saved=saved;
      onMutation();
      return reply(saved);
    } finally { saving=false; }
  }

  async function respond(message) {
    const {operation,payload,requestId} = message;
    const type = 'text-reviewer-reply';
    const reply = result => post({type,requestId,result});
    try {
      const version = message.schemaVersion;
      const originalVersion=version===p.WIRE_V3 || version===p.WIRE_V4;
      if (![p.WIRE,p.WIRE_V2,p.WIRE_V3,p.WIRE_V4].includes(version)) fix('TEXT_REVIEWER_INCOMPATIBLE');
      if (operation === 'cancel') {
        if (request?.id === requestId && request.version === version) request = null;
        if (session?.id === requestId && session.version === version) session = null;
        return;
      }
      const platform = operation === 'save' ? session?.platform : payload?.platform;
      const newBinding = () => ({page:api.currentPage,fileKey:api.fileKey || null,selection:Array.from(api.currentPage.selection)});
      const readBinding = () => {
        if (payload?.scopeId === undefined) return newBinding();
        if (inspected?.id !== payload.scopeId || inspected.version !== version) fix('TEXT_REVIEWER_STALE');
        return inspected.binding;
      };
      const read = async binding => {
        const capture = captureReview(api,version,platform,hash,binding);
        if (capture.editorialBody) {
          try {
            const original = await captureEditorialPassport(api,passportScripts,capture.selection);
            if (original) capture.data.passportEvidence = passportEvidence(capture.editorialBody,original,hash,capture.nodes.map(node => node.id));
          } catch { /* Freshness proof is optional for an existing document. */ }
        }
        const evidence = capture.data?.passportEvidence;
        if (evidence && capture.overrides.size) {
          const fields = Object.assign({},evidence.fields);
          for (const field of capture.overrides) fields[field] = 'unknown';
          capture.data.passportEvidence = {readiness:'unknown',fields,links:evidence.links};
        }
        return capture;
      };
      if (operation === 'focus') {
        const node = session?.capture.nodes.find(n => n.id === payload?.screenId);
        if (!node || session.version !== version || !visible(node) || session.capture.page !== api.currentPage) fix('TEXT_REVIEWER_STALE');
        api.viewport.scrollAndZoomIntoView([node]); return reply({focused:true});
      }
      if (saving) fix('TEXT_REVIEWER_BUSY');
      if (originalVersion && operation!=='clarify-passport') {
        await respondOriginal(version,operation,payload,requestId,reply);
        return;
      }
      if (operation === 'inspect') {
        const binding = readBinding();
        const context = payload?.probeOriginal && (originals || reviewerCurrent) ?
          {status:'capabilities'} : readContext(captureReview(api,version,platform,hash,binding));
        inspected = {id:requestId,version,binding};
        const result=Object.assign({},context,{scopeId:requestId});
        if (originals) result.originalsRevision=originals.revision;
        if (reviewerCurrent) result.reviewerCurrentRevision=reviewerCurrent.revision;
        return reply(result);
      }
      if (operation === 'clarify-passport') {
        if (version !== p.WIRE_V2 && !originalVersion) fix('TEXT_REVIEWER_INCOMPATIBLE');
        if (isBusy()) fix('TEXT_REVIEWER_BUSY');
        const answers = clarifications.answersFrom(payload?.fields);
        const original=originalVersion ? originalInspection : null;
        if (originalVersion && (!original || original.id!==payload?.scopeId || original.version!==version)) fix('TEXT_REVIEWER_STALE');
        const binding = original ? original.binding : readBinding();
        const requirePassport = bound => {
          if (!bound) fix('TEXT_REVIEWER_STALE');
          if (!bound.passportFrame || bound.info.passportRevision !== payload?.revision) fix('TEXT_REVIEWER_STALE');
          return bound;
        };
        const before = request;
        const first = requirePassport(original ? (await readOriginal(binding)).bound : reviewPassport(api,version,hash,binding));
        if (original && (originalInspection!==original || request!==before || saving || isBusy())) fix('TEXT_REVIEWER_STALE');
        const plan = clarifications.plan(first.passportFrame,first.saved,first.layout.lines,answers);
        const work={id:requestId,version};
        request=work;
        session=null;
        saving=true;
        try {
          const guard = () => {
            if (request !== work || isBusy()) fix('TEXT_REVIEWER_STALE');
          };
          const neededFonts = clarifications.fontsFor(plan,fonts.regular);
          await boundedRead(() => Promise.all(neededFonts.map(font=>api.loadFontAsync(font))),8000,guard);
          const bound = requirePassport(original ? (await readOriginal(binding)).bound : reviewPassport(api,version,hash,binding));
          guard();
          const freshPlan = clarifications.plan(bound.passportFrame,bound.saved,bound.layout.lines,answers);
          if (JSON.stringify(clarifications.fontsFor(freshPlan,fonts.regular)) !== JSON.stringify(neededFonts) ||
              freshPlan.changes.length !== plan.changes.length ||
              freshPlan.changes.some((change,i) => change.layer !== plan.changes[i].layer || change.source !== plan.changes[i].source))
            fix('TEXT_REVIEWER_STALE');
          clarifications.write(freshPlan,editablePassportBodySeal(bound.layout.body,hash),hash);
          onMutation();
          // Reading the updated passport does not depend on Proxy or its later result.
          bound.layout = passportLines(bound.passportFrame);
          bound.base = readPassport(bound.passportFrame,bound.layout);
          bound.saved = clarifications.read(bound.passportFrame,bound.base,bound.layout.lines,hash);
          bound.info = {name:bound.info.name,screens:bound.info.screens};
          return reply({saved:true,context:Object.assign(passportContext(api,bound,hash),{scopeId:payload.scopeId})});
        } finally { saving=false; }
      }
      if (operation === 'capture') {
        const work={id:requestId,version};
        request=work;
        session=null;
        const binding = readBinding();
        const capture = await read(binding);
        if (request !== work) fix('TEXT_REVIEWER_STALE');
        if (capture.status !== 'ready') return reply(capture);
        if (payload?.passportRevision && payload.passportRevision !== capture.info.passportRevision) fix('TEXT_REVIEWER_STALE');
        const expected = digest(capture);
        const guard = () => { if (request !== work || api.currentPage !== capture.page) fix('TEXT_REVIEWER_STALE'); };
        const images = await takeImages(api,capture,guard);
        const current = await read(binding);
        guard();
        if (current.status !== 'ready' || digest(current) !== expected) fix('TEXT_REVIEWER_STALE');
        session={id:requestId,version,platform,capture,images,expected,binding};
        const screens=capture.data.screens.map(s => Object.assign({},s,{image:images.get(s.id)}));
        const result={status:'ready',captureId:requestId,data:Object.assign({},capture.data,{screens})};
        if (version === p.WIRE_V2) result.passportRevision = capture.info.passportRevision;
        return reply(result);
      }
      if (operation !== 'save' || !session || session.version !== version || payload?.captureId !== session.id ||
          version === p.WIRE_V2 && payload?.platform !== session.platform ||
          payload.result?.schemaVersion !== version || !p.resultValid(payload.result) || p.stopped(payload.result)) fix('TEXT_REVIEWER_STALE');
      if (isBusy()) fix('TEXT_REVIEWER_BUSY');
      const expected = session, result = payload.result;
      const ids = expected.capture.data.screens.map(s => s.id);
      const prior = expected.capture.data.history;
      if (ids.join(',') !== result.screens.map(s => s.id).join(',') || result.run !== (prior?.run || 0)+1 ||
          version === p.WIRE_V2 && !p.historyExtends(prior,result.history,hash)) fix('TEXT_REVIEWER_STALE');
      saving=true;
      try {
        const guard = () => { if (session !== expected || isBusy() || api.currentPage !== expected.capture.page) fix('TEXT_REVIEWER_STALE'); };
        await boundedRead(() => Promise.all(Object.values(fonts).map(font => api.loadFontAsync(font))),8000,guard);
        const current = await read(expected.binding);
        if (current.status !== 'ready' || digest(current) !== expected.expected || current.body !== expected.capture.body) fix('TEXT_REVIEWER_STALE');
        const images = await takeImages(api,current,guard);
        const fresh = await read(expected.binding);
        guard();
        if (fresh.status !== 'ready' || digest(fresh) !== expected.expected || fresh.body !== current.body ||
          ids.some(id => images.get(id) !== expected.images.get(id))) fix('TEXT_REVIEWER_STALE');
        const saved=render(api,fresh,result,fonts);
        onMutation();
        reply(saved);
      } finally { saving=false; }
    } catch (error) {
      const code = /^TEXT_REVIEWER_[A-Z_]+$/.test(error?.message || '') ? error.message :
        /^TASK_PASSPORT_/.test(error?.message || '') ? error.message.replace('TASK_PASSPORT_','TEXT_REVIEWER_') :
          operation === 'clarify-passport' ? 'TEXT_REVIEWER_PASSPORT_WRITE_FAILED' :
            operation === 'save' ? 'TEXT_REVIEWER_WRITE_FAILED' : 'TEXT_REVIEWER_CAPTURE_FAILED';
      post({type,requestId,error:code});
    }
  }
  return {busy:() => saving,accept(message) {
    if (message?.type !== 'text-reviewer-request') return false;
    if (typeof message.requestId === 'string' && /^[a-z0-9-]{8,120}$/i.test(message.requestId)) void respond(message);
    return true;
  }};
}

module.exports = {createTextReviewerBridge,captureReview,readPassport};
