const {captureFlow,readPassportEditorialContext} = require('../task-passport/native');
const {boundedRead,parallel} = require('../../document-audit/reads');
const p = require('./protocol');
const {NS,TYPE,MAX_SCREENS,clean} = p;
const BODY = 'apollo-text-review-body-v1';
const BODY_V2 = 'apollo-text-review-body-v2';
const otherReviewTypes = new Set([TYPE,'text-review','text-review-summary','text-review-screen']);
const tag = (node,key) => node.getSharedPluginData?.(NS,key) || '';
const visible = node => !node.removed && node.visible !== false && node.opacity !== 0;
const text = node => node?.type === 'TEXT' && visible(node) ? clean(node.characters) : '';
const passportNode = node => node.type === 'FRAME' && (tag(node,'type') === 'task-passport' || /^Паспорт задачи(?:\s|$)/iu.test(node.name));
const fix = error => { throw Error(error); };

function readPassport(node) {
  const items = [], bad = new Set();
  const missing = /^Нужно заполнить(?:\s|$)/iu;
  const hypothesis = /^Гипотеза\b|^Гипотеза\s*[-—]/iu;
  function add(field, layer, hypothetical) {
    const value = text(layer);
    if (!value || missing.test(value)) { bad.add(field); return; }
    if (/^Не указано$/iu.test(value)) return;
    items.push({id:layer.id,field,text:value,hypothesis:hypothetical});
  }
  if (!node) return {items,missing:p.REQUIRED};
  const body = (node.children || []).find(child => tag(child,'body') === 'apollo-body-v1' && visible(child));
  for (const section of (body || node).children || []) {
    if (section.type !== 'FRAME' || !visible(section)) continue;
    if (body) {
      let field = null;
      const rows = section.children || [];
      for (const [index,layer] of rows.entries()) {
        const value = text(layer);
        if (!value) continue;
        const marked = tag(layer,'review-field');
        if (!marked && layer.fontSize === 13) { field = p.fieldForLabel(value); continue; }
        if (marked && !Object.prototype.hasOwnProperty.call(p.LABELS,marked)) continue;
        if (marked || (field && layer.fontSize === 15)) add(marked || field,layer,hypothesis.test(text(rows[index+1])));
      }
      continue;
    }
    // The original Codex renderer used a frame per row with the label inside its header.
    for (const row of section.children || []) {
      if (row.type !== 'FRAME' || !visible(row)) continue;
      const [header,...values] = row.children || [];
      const label = (header?.children || []).map(text).find(Boolean);
      const field = p.fieldForLabel(label);
      const labels = (header?.children || []).flatMap(child => [text(child),...(child.children || []).map(text)]);
      if (field) for (const value of values.filter(layer => layer.type === 'TEXT')) add(field,value,labels.some(s => hypothesis.test(s)));
    }
  }
  return {items,missing:p.REQUIRED.filter(field => bad.has(field) || !items.some(item => item.field === field))};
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

function captureReview(api,version=p.WIRE,platform,hash) {
  const page = api.currentPage;
  const selected = Array.from(page.selection).filter(visible);
  const explicitly = selected.filter(passportNode);
  const selection = selected.filter(n => !passportNode(n) && !otherReviewTypes.has(tag(n,'type')));
  if (!selection.length) return {status:'selection'};
  const isV2 = version === p.WIRE_V2;
  const capture = captureFlow(api,{selection,review:true,rawReview:isV2});
  if (capture.screenIds.length > MAX_SCREENS) fix('TEXT_REVIEWER_CAPTURE_LIMIT');
  const ids = capture.screenIds.slice().sort();
  const candidates = explicitly.length ? explicitly : page.children.filter(n => {
    if (!passportNode(n) || !visible(n)) return false;
    const flow = tag(n,'flow');
    return flow === capture.key || flow === ids.join(',');
  });
  const info = {name:capture.snapshot.name,screens:ids.length};
  if (candidates.length > 1) return Object.assign(info,{status:'ambiguous'});
  if (!candidates.length) return Object.assign(info,{status:'missing'});
  const passportFrame = candidates[0], passport = readPassport(passportFrame);
  if (passport.missing.length) {
    info.missing = passport.missing.map(field => p.LABELS[field]);
    if (!isV2 || !passport.items.some(item => p.REQUIRED.includes(item.field) && !item.hypothesis)) return Object.assign(info,{status:'incomplete'});
  }
  const idMap = new Map(capture.snapshot.screens.map((s,index) => [s.id,capture.screenIds[index]]));
  const layout = new Map(capture.snapshot.screens.map((s,index) => [capture.screenIds[index],s.box]));
  const links = capture.snapshot.links.map(link => ({from:idMap.get(link.from) || null,to:idMap.get(link.to) || null,signal:link.signal}));
  const screens = capture.snapshot.screens.map((s,index) => {
    const id = capture.screenIds[index], texts = capture.reviewTexts.get(id);
    if (!isV2) return {id,name:s.name,texts};
    const raw = new Map(capture.rawReviewTexts.get(id));
    return {id,name:s.name,texts:texts.map(item => Object.assign({},item,{text:raw.get(item.id)}))};
  });
  if (passport.items.length > 75 || passport.items.some(item => item.text.length > 1200) ||
      screens.some(s => s.texts.length > 140 || s.texts.some(t => t.text.length > 1200)) ||
      screens.flatMap(s => s.texts).reduce((size,t) => size+t.text.length,0) > 36000) fix('TEXT_REVIEWER_CAPTURE_LIMIT');
  const key = [page.id,passportFrame.id,ids.join(',')].join('/');
  const existing = ownFrame(page,key), {body,history} = historyOf(existing,ids,version);
  const data = {name:info.name,screens,links,passport:passport.items,history};
  if (isV2) {
    const scope = p.reviewScope(capture,platform,hash);
    if (!p.scopeValid(scope)) fix('TEXT_REVIEWER_CAPTURE_LIMIT');
    data.scope = scope;
    const passportBodies = passportFrame.children.filter(child => tag(child,'body') === 'apollo-body-v1' && visible(child));
    const proof = passportBodies.length === 1 && readPassportEditorialContext(passportBodies[0],capture,hash);
    const context = proof?.editorialContext;
    data.passportEvidence = context && context.readiness !== 'unknown' ? {
      readiness:context.readiness,fields:context.fields,
      links:context.links.map(link => Object.assign({},link,{from:idMap.get(link.from),to:idMap.get(link.to)})),
    } : null;
  }
  return {status:'ready',info, key, data, page, existing, body, nodes:capture.nodes, layout};
}

async function takeImages(api,capture,guard) {
  const images = new Map();
  let size = 0;
  await parallel(capture.nodes,2,async node => {
    const png = await boundedRead(() => node.exportAsync({format:'PNG',constraint:{type:'SCALE',value:Math.min(1,1600/node.width,1600/node.height)}}),20000,guard);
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
  let frame = existing, body;
  const created = [];
  function stack(name,gap,padding = 0) {
    const node = api.createFrame(); created.push(node);
    node.name=name; node.layoutMode='VERTICAL'; node.itemSpacing=gap;
    node.paddingLeft=node.paddingRight=node.paddingTop=node.paddingBottom=padding;
    node.primaryAxisSizingMode='AUTO'; node.counterAxisSizingMode='FIXED'; node.fills=[];
    return node;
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
    if (!existing) place(capture,frame);
    if (prior) prior.remove();
    return {frameId:frame.id};
  } catch (error) {
    for (const node of created.reverse()) if (!node.removed) node.remove();
    throw error;
  }
}

function createTextReviewerBridge({api,post,hash,isBusy = () => false,onMutation = () => {}}) {
  let session = null, saving = false, request = null;
  const digest = capture => hash([capture.key,Array.from(capture.layout),capture.data]);
  async function respond(message) {
    const {operation,payload,requestId} = message;
    const type = 'text-reviewer-reply';
    const reply = result => post({type,requestId,result});
    try {
      const version = message.schemaVersion;
      if (![p.WIRE,p.WIRE_V2].includes(version)) fix('TEXT_REVIEWER_INCOMPATIBLE');
      if (operation === 'cancel') {
        if (request?.id === requestId && request.version === version) request = null;
        if (session?.id === requestId && session.version === version) session = null;
        return;
      }
      const platform = operation === 'save' ? session?.platform : payload?.platform;
      const read = () => captureReview(api,version,platform,hash);
      if (operation === 'focus') {
        const node = session?.capture.nodes.find(n => n.id === payload?.screenId);
        if (!node || session.version !== version || !visible(node) || session.capture.page !== api.currentPage) fix('TEXT_REVIEWER_STALE');
        api.viewport.scrollAndZoomIntoView([node]); return reply({focused:true});
      }
      if (saving) fix('TEXT_REVIEWER_BUSY');
      if (operation === 'inspect') {
        const capture = read();
        return reply(capture.status === 'ready' ? Object.assign({},capture.info,{status:'ready',previous:!!capture.data.history}) : capture);
      }
      if (operation === 'capture') {
        const work={id:requestId,version};
        request=work;
        session=null;
        const capture = read();
        if (capture.status !== 'ready') return reply(capture);
        const expected = digest(capture);
        const guard = () => { if (request !== work || api.currentPage !== capture.page) fix('TEXT_REVIEWER_STALE'); };
        const images = await takeImages(api,capture,guard);
        const current = read();
        guard();
        if (current.status !== 'ready' || digest(current) !== expected) fix('TEXT_REVIEWER_STALE');
        session={id:requestId,version,platform,capture,images,expected};
        const screens=capture.data.screens.map(s => Object.assign({},s,{image:images.get(s.id)}));
        return reply({status:'ready',captureId:requestId,data:Object.assign({},capture.data,{screens})});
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
        const fonts={regular:{family:'Inter',style:'Regular'},medium:{family:'Inter',style:'Medium'}};
        await boundedRead(() => Promise.all(Object.values(fonts).map(font => api.loadFontAsync(font))),8000,guard);
        const current = read();
        if (current.status !== 'ready' || digest(current) !== expected.expected || current.body !== expected.capture.body) fix('TEXT_REVIEWER_STALE');
        const images = await takeImages(api,current,guard);
        const fresh = read();
        if (fresh.status !== 'ready' || digest(fresh) !== expected.expected || fresh.body !== current.body ||
          ids.some(id => images.get(id) !== expected.images.get(id))) fix('TEXT_REVIEWER_STALE');
        const saved=render(api,fresh,result,fonts);
        onMutation();
        reply(saved);
      } finally { saving=false; }
    } catch (error) {
      const code = /^TEXT_REVIEWER_[A-Z_]+$/.test(error?.message || '') ? error.message :
        /^TASK_PASSPORT_/.test(error?.message || '') ? error.message.replace('TASK_PASSPORT_','TEXT_REVIEWER_') :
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
